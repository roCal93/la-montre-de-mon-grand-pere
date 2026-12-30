import { createHash, randomUUID } from 'node:crypto'

export const STAGING_SITE = 'https://la-montre-de-mon-grand-pere-git-dev-atelier-rocal93s-projects.vercel.app'
const CLIENT_EMAILS = ['atelier-a@example.invalid', 'atelier-b@example.invalid']
const PRO_EMAIL = 'atelier-pro@example.invalid'
const DOCUMENT_ID = /^[A-Za-z0-9]{24}$/
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const MAX_ATTEMPTS = 5
const SAFE_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000
type Env = Record<string, string | undefined>
type RecipientKind = 'customer' | 'professional'
export type NotificationTarget = { requestId: string; recipientKind: RecipientKind; recipientEmail: string }
type DeliveryMode = 'simulate' | 'test'
type DeliveryStatus = 'pending' | 'processing' | 'retry' | 'simulated' | 'sent' | 'failed'

export const stagingEnabled = (env: Env) => env.ATELIER_REQUESTS_ENABLED === 'true' &&
  env.RAILWAY_ENVIRONMENT_NAME === 'staging'

function configuration(env: Env) {
  const apiKey = env.ATELIER_RESEND_API_KEY?.trim()
  const to = env.ATELIER_EMAIL_TEST_RECIPIENT?.trim()
  const from = env.ATELIER_EMAIL_FROM?.trim()
  if (!apiKey?.startsWith('re_') || !to || !from ||
      !EMAIL.test(to) || !EMAIL.test(from) || to.endsWith('.invalid') ||
      from.endsWith('.invalid')) return null
  return { apiKey, to, from, fingerprint: createHash('sha256').update(apiKey).digest('hex') }
}

function allowedTarget(target: NotificationTarget) {
  return DOCUMENT_ID.test(target.requestId) &&
    (target.recipientKind === 'customer' ? CLIENT_EMAILS.includes(target.recipientEmail) :
      target.recipientKind === 'professional' && target.recipientEmail === PRO_EMAIL)
}

export function notificationContent(target: NotificationTarget) {
  if (!allowedTarget(target)) throw new Error('Invalid staging notification target')
  const subject = target.recipientKind === 'customer'
    ? 'Vous avez un nouveau message de L’Atelier'
    : 'L’Atelier — Nouveau message d’un client'
  const targetPath = target.recipientKind === 'customer'
    ? `/fr/espace-client/demandes-de-service/${target.requestId}`
    : `/fr/espace-client/admin/demandes-de-service/${target.requestId}`
  return { subject, targetPath }
}

export function notificationData(messageId: string, target: NotificationTarget, env: Env, now = new Date()) {
  if (!stagingEnabled(env) || !DOCUMENT_ID.test(messageId)) throw new Error('Atelier notification disabled')
  const { subject, targetPath } = notificationContent(target)
  const deliveryMode: DeliveryMode = env.ATELIER_EMAIL_MODE === 'test' ? 'test' : 'simulate'
  const config = deliveryMode === 'test' ? configuration(env) : null
  return {
    event_key: `message:${messageId}:${target.recipientKind}`,
    message_document_id: messageId, request_document_id: target.requestId,
    recipient_kind: target.recipientKind, recipient_email: target.recipientEmail,
    subject, target_path: targetPath, delivery_mode: deliveryMode,
    delivery_status: 'pending', attempts: 0, next_attempt_at: now.toISOString(),
    ...(config ? { test_to: config.to, test_from: config.from, key_fingerprint: config.fingerprint } : {}),
  }
}

/** Both writes share the same transaction. No HTTP send occurs in the message request. */
export async function persistMessageAndNotification<T extends { documentId: string }>(
  deps: { transaction: <R>(work: () => Promise<R>) => Promise<R>; createMessage: () => Promise<T>; createNotification: (data: ReturnType<typeof notificationData>) => Promise<unknown> },
  target: NotificationTarget, env: Env,
): Promise<T> {
  return deps.transaction(async () => {
    const message = await deps.createMessage()
    await deps.createNotification(notificationData(message.documentId, target, env))
    return message
  })
}

export type OutboxRow = ReturnType<typeof notificationData> & {
  id: number; message_document_id: string; delivery_status: DeliveryStatus;
  first_attempt_at?: string | Date | null; lease_until?: string | Date | null;
}
type Write = Record<string, string | number | null>
type WorkerDeps = {
  getDue: (now: string, modes: DeliveryMode[]) => Promise<OutboxRow[]>
  claim: (row: OutboxRow, now: string, update: Write) => Promise<boolean>
  finish: (id: number, lease: string, update: Write) => Promise<unknown>
  transport: (request: { apiKey: string; from: string; to: string; subject: string; text: string; idempotencyKey: string }) => Promise<{ id: string }>
}

export class DeliveryFailure extends Error {
  readonly code: string
  readonly retryable: boolean
  constructor(code: string, retryable: boolean) { super(code); this.code = code; this.retryable = retryable }
}

/** Staging transport. Only the single configured test mailbox may receive messages. */
export async function sendWithResend(request: Parameters<WorkerDeps['transport']>[0], http = fetch) {
  const response = await http('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error',
    headers: { Authorization: `Bearer ${request.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': request.idempotencyKey },
    body: JSON.stringify({ from: request.from, to: [request.to], subject: request.subject, text: request.text }),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    // Retry transient errors. Do not retain provider payloads, keys or addresses in the logs.
    const retryable = response.status === 429 || response.status === 409 || response.status >= 500
    throw new DeliveryFailure(`provider_http_${response.status}`, retryable)
  }
  const payload = await response.json() as { id?: unknown }
  if (typeof payload.id !== 'string' || !/^[0-9A-Za-z-]{1,100}$/.test(payload.id)) {
    throw new DeliveryFailure('provider_response_invalid', true)
  }
  return { id: payload.id }
}

export async function processOutbox(deps: WorkerDeps, env: Env, clock = () => new Date()) {
  if (!stagingEnabled(env)) return 0
  const modes: DeliveryMode[] = env.ATELIER_EMAIL_MODE === 'test' ? ['simulate', 'test'] : ['simulate']
  const rows = await deps.getDue(clock().toISOString(), modes)
  let processed = 0
  for (const row of rows) {
    if (!stagingEnabled(env) || !modes.includes(row.delivery_mode)) continue
    const now = clock()
    const lease = randomUUID()
    const attempts = row.attempts + 1
    const first = row.first_attempt_at ? new Date(row.first_attempt_at) : now
    const claim = await deps.claim(row, now.toISOString(), {
      delivery_status: 'processing', attempts, first_attempt_at: first.toISOString(),
      lease_token: lease, lease_until: new Date(now.getTime() + 120000).toISOString(),
    })
    if (!claim) continue
    const finish = (status: DeliveryStatus, extra: Write = {}) => deps.finish(row.id, lease, {
      delivery_status: status, lease_token: null, lease_until: null, ...extra,
    })
    try {
      const target: NotificationTarget = { requestId: row.request_document_id, recipientKind: row.recipient_kind, recipientEmail: row.recipient_email }
      const content = notificationContent(target)
      if (!DOCUMENT_ID.test(row.message_document_id) || row.event_key !== `message:${row.message_document_id}:${target.recipientKind}` ||
          row.subject !== content.subject || row.target_path !== content.targetPath) {
        throw new DeliveryFailure('invalid_event', false)
      }
      if (row.delivery_mode === 'simulate') {
        await finish('simulated', { processed_at: clock().toISOString(), last_error: null })
      } else {
        // Mode, recipient, sender and API account must still match the immutable event.
        const config = configuration(env)
        if (env.ATELIER_EMAIL_MODE !== 'test' || !config || config.to !== row.test_to ||
            config.from !== row.test_from || config.fingerprint !== row.key_fingerprint) {
          throw new DeliveryFailure('test_configuration_missing_or_changed', false)
        }
        // Resend keeps idempotency keys for 24 h; stop before that window expires.
        if (attempts > MAX_ATTEMPTS || !Number.isFinite(first.getTime()) ||
            now.getTime() - first.getTime() >= SAFE_RETRY_WINDOW_MS) {
          throw new DeliveryFailure('retry_window_expired', false)
        }
        if (!stagingEnabled(env)) throw new DeliveryFailure('staging_disabled', false)
        const result = await deps.transport({
          apiKey: config.apiKey, from: config.from, to: config.to,
          subject: `[TEST ATELIER] ${content.subject}`,
          text: `Bonjour,\n\nUn nouveau message vous attend dans votre espace Atelier.\n\nConsulter la conversation : ${STAGING_SITE}${content.targetPath}\n\nConnectez-vous à votre compte pour le lire.\n\nLa Montre de mon Grand-Père\n\nNotification de test — aucun message client n’est inclus.`,
          idempotencyKey: row.event_key,
        })
        await finish('sent', { processed_at: clock().toISOString(), provider_id: result.id, last_error: null })
      }
      processed++
    } catch (error) {
      const failure = error instanceof DeliveryFailure ? error : new DeliveryFailure('transport_or_storage_error', true)
      const retry = failure.retryable && attempts < MAX_ATTEMPTS &&
        clock().getTime() - first.getTime() < SAFE_RETRY_WINDOW_MS
      await finish(retry ? 'retry' : 'failed', {
        last_error: failure.code,
        ...(retry ? { next_attempt_at: new Date(clock().getTime() + 60000 * 2 ** (attempts - 1)).toISOString() } :
          { processed_at: clock().toISOString() }),
      })
    }
  }
  return processed
}
