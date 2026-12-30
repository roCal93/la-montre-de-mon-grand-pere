import type { Core } from '@strapi/strapi'
import { processOutbox, sendWithResend, stagingEnabled } from './outbox'

const UID = 'api::atelier-notification.atelier-notification'
const due = (now: string) => ({
  $or: [
    { delivery_status: { $in: ['pending', 'retry'] }, next_attempt_at: { $lte: now } },
    { delivery_status: 'processing', lease_until: { $lte: now } },
  ],
})

export async function runAtelierNotifications(strapi: Core.Strapi) {
  if (!stagingEnabled(process.env)) return
  // Use Query Engine for atomic compare-and-set on scalar fields; no relation writes.
  const query = () => strapi.db.query(UID as any) as any
  try {
    await processOutbox({
      getDue: (now, modes) => query().findMany({
        where: { ...due(now), delivery_mode: { $in: modes } },
        orderBy: { id: 'asc' }, limit: 10,
      }),
      claim: async (row, now, update) => {
        const result = await query().updateMany({
          where: { id: row.id, attempts: row.attempts, delivery_status: row.delivery_status, ...due(now) },
          data: update,
        })
        return result.count === 1
      },
      finish: (id, lease, update) => query().updateMany({
        where: { id, delivery_status: 'processing', lease_token: lease }, data: update,
      }),
      transport: sendWithResend,
    }, process.env)
  } catch {
    // Never expose email identities, API keys, message contents or provider payloads.
    strapi.log.error('[atelier-notifications] Notification worker interrupted; pending leases will recover.')
  }
}
