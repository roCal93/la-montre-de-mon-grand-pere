import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notificationData, persistMessageAndNotification, processOutbox, sendWithResend, DeliveryFailure, STAGING_SITE, type OutboxRow } from './outbox.ts'

const ID = 'a'.repeat(24)
const MESSAGE = 'b'.repeat(24)
const target = { requestId: ID, recipientKind: 'customer' as const, recipientEmail: 'atelier-a@example.invalid' }
const staging = { ATELIER_REQUESTS_ENABLED: 'true', RAILWAY_ENVIRONMENT_NAME: 'staging' }
const testEnv = { ...staging, ATELIER_EMAIL_MODE: 'test', ATELIER_RESEND_API_KEY: 're_FAKE_TEST_ONLY', ATELIER_EMAIL_TEST_RECIPIENT: 'owner@example.com', ATELIER_EMAIL_FROM: 'sender@example.com' }
const time = new Date('2026-12-30T08:00:00Z')

function setup(env: Record<string, string | undefined> = staging) {
  const row = { ...notificationData(MESSAGE, target, env, time), id: 1 } as OutboxRow & Record<string, any>
  const transports: any[] = []
  let now = time.getTime()
  let fail: Error | null = null
  const deps = {
    async getDue(at: string, modes: string[]) {
      return modes.includes(row.delivery_mode) &&
        ((['pending', 'retry'].includes(row.delivery_status) && row.next_attempt_at <= at) ||
          (row.delivery_status === 'processing' && String(row.lease_until) <= at)) ? [{ ...row }] : []
    },
    async claim(previous: OutboxRow, _at: string, data: Record<string, unknown>) {
      if (row.attempts !== previous.attempts || row.delivery_status !== previous.delivery_status) return false
      Object.assign(row, data)
      return true
    },
    async finish(id: number, lease: string, data: Record<string, unknown>) {
      if (id === row.id && row.lease_token === lease) Object.assign(row, data)
    },
    async transport(request: any) {
      transports.push(request)
      if (fail) throw fail
      return { id: 'provider-test-id' }
    },
  }
  return { row, deps, transports, clock: () => new Date(now), advance: (ms: number) => { now += ms }, setFailure: (error: Error | null) => { fail = error } }
}

test('notification targets the opposite role and never stores the original message body', () => {
  const a = notificationData(MESSAGE, target, staging, time)
  assert.equal(a.delivery_mode, 'simulate')
  assert.equal(a.delivery_status, 'pending')
  assert.equal(a.target_path, `/fr/espace-client/demandes-de-service/${ID}`)
  assert.equal(a.recipient_email, target.recipientEmail)
  assert.equal('body' in a, false)
  const b = notificationData(MESSAGE, { ...target, recipientKind: 'professional', recipientEmail: 'atelier-pro@example.invalid' }, staging, time)
  assert.equal(b.target_path, `/fr/espace-client/admin/demandes-de-service/${ID}`)
  assert.notEqual(a.event_key, b.event_key)
  assert.throws(() => notificationData(MESSAGE, { ...target, recipientEmail: 'real@example.com' }, staging))
  assert.throws(() => notificationData(MESSAGE, target, { ...staging, RAILWAY_ENVIRONMENT_NAME: 'production' }))
  assert.throws(() => notificationData('wrong', target, staging))
})

test('message and notification are committed atomically; enqueue failure rolls back the message', async () => {
  let messages: any[] = [], events: any[] = []
  let fail = false
  const deps = {
    async transaction<T>(work: () => Promise<T>) {
      const a = messages.slice(), b = events.slice()
      try { return await work() } catch (error) { messages = a; events = b; throw error }
    },
    async createMessage() { const row = { documentId: MESSAGE, body: 'private' }; messages.push(row); return row },
    async createNotification(event: any) { if (fail) throw new Error('outbox failed'); events.push(event) },
  }
  await persistMessageAndNotification(deps, target, staging)
  assert.equal(messages.length, 1)
  assert.equal(events.length, 1)
  assert.equal(JSON.stringify(events).includes('private'), false)
  fail = true
  await assert.rejects(persistMessageAndNotification(deps, target, staging))
  assert.equal(messages.length, 1)
  assert.equal(events.length, 1)
})

test('simulation processes once and never calls the transport, even after test mode enabled', async () => {
  const x = setup()
  await Promise.all([processOutbox(x.deps, testEnv, x.clock), processOutbox(x.deps, testEnv, x.clock)])
  assert.equal(x.row.delivery_status, 'simulated')
  assert.equal(x.row.attempts, 1)
  assert.equal(x.transports.length, 0)
  await processOutbox(x.deps, testEnv, x.clock)
  assert.equal(x.row.attempts, 1)
})

test('only an explicitly configured test mailbox can receive a real test; concurrent workers claim once', async () => {
  const x = setup(testEnv)
  await Promise.all([processOutbox(x.deps, testEnv, x.clock), processOutbox(x.deps, testEnv, x.clock)])
  assert.equal(x.row.delivery_status, 'sent')
  assert.equal(x.transports.length, 1)
  const sent = x.transports[0]
  assert.equal(sent.to, testEnv.ATELIER_EMAIL_TEST_RECIPIENT)
  assert.equal(sent.from, testEnv.ATELIER_EMAIL_FROM)
  assert.equal(sent.idempotencyKey, x.row.event_key)
  assert.ok(sent.subject.startsWith('[TEST ATELIER]'))
  assert.ok(sent.text.includes(STAGING_SITE + x.row.target_path))
  assert.ok(!sent.text.includes(target.recipientEmail))
})

test('disabled staging or disabled test mode never claims test jobs; changed configuration fails closed', async () => {
  const x = setup(testEnv)
  await processOutbox(x.deps, { ...testEnv, RAILWAY_ENVIRONMENT_NAME: 'production' }, x.clock)
  await processOutbox(x.deps, staging, x.clock)
  assert.equal(x.row.attempts, 0)
  assert.equal(x.transports.length, 0)
  await processOutbox(x.deps, { ...testEnv, ATELIER_EMAIL_TEST_RECIPIENT: 'other@example.com' }, x.clock)
  assert.equal(x.row.delivery_status, 'failed')
  assert.equal(x.transports.length, 0)
  const y = setup({ ...testEnv, ATELIER_RESEND_API_KEY: undefined })
  await processOutbox(y.deps, testEnv, y.clock)
  assert.equal(y.row.delivery_status, 'failed')
  assert.equal(y.transports.length, 0)
})

test('recover failed sends using the same key; no automatic resend after expiry', async () => {
  const x = setup(testEnv)
  x.setFailure(new DeliveryFailure('provider_http_503', true))
  await processOutbox(x.deps, testEnv, x.clock)
  assert.equal(x.row.delivery_status, 'retry')
  await processOutbox(x.deps, testEnv, x.clock)
  assert.equal(x.transports.length, 1)
  x.advance(60000)
  x.setFailure(null)
  await processOutbox(x.deps, testEnv, x.clock)
  assert.equal(x.row.delivery_status, 'sent')
  assert.equal(x.transports[0].idempotencyKey, x.transports[1].idempotencyKey)

  const y = setup(testEnv)
  y.setFailure(new Error('timeout'))
  await processOutbox(y.deps, testEnv, y.clock)
  y.advance(24 * 60 * 60 * 1000)
  await processOutbox(y.deps, testEnv, y.clock)
  assert.equal(y.row.delivery_status, 'failed')
  assert.equal(y.transports.length, 1)
})

test('expired processing lease recovers, with the same delivery key', async () => {
  const x = setup(testEnv)
  Object.assign(x.row, { delivery_status: 'processing', attempts: 1, first_attempt_at: time.toISOString(), lease_until: time.toISOString(), lease_token: 'old-worker' })
  await processOutbox(x.deps, testEnv, x.clock)
  assert.equal(x.row.delivery_status, 'sent')
  assert.equal(x.row.attempts, 2)
  assert.equal(x.transports.length, 1)
})

test('permanent provider failure is recorded without retry; forged event is not sent', async () => {
  const x = setup(testEnv)
  x.setFailure(new DeliveryFailure('provider_http_400', false))
  await processOutbox(x.deps, testEnv, x.clock)
  assert.equal(x.row.delivery_status, 'failed')
  const y = setup(testEnv)
  y.row.target_path = 'https://evil.example'
  await processOutbox(y.deps, testEnv, y.clock)
  assert.equal(y.row.delivery_status, 'failed')
  assert.equal(y.transports.length, 0)
})

test('Resend adapter sends exact test payload and idempotency header using mocked HTTP', async () => {
  const args = { apiKey: 're_FAKE', from: 'sender@example.com', to: 'owner@example.com', subject: 'test', text: 'test only', idempotencyKey: 'event-key' }
  const http = async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(url, 'https://api.resend.com/emails')
    assert.equal(new Headers(init?.headers).get('idempotency-key'), args.idempotencyKey)
    assert.deepEqual(JSON.parse(String(init?.body)).to, [args.to])
    return new Response(JSON.stringify({ id: 'test-123' }), { status: 200 })
  }
  assert.deepEqual(await sendWithResend(args, http as typeof fetch), { id: 'test-123' })
  await assert.rejects(sendWithResend(args, (async () => new Response('', { status: 429 })) as typeof fetch),
    (e: any) => e instanceof DeliveryFailure && e.retryable)
})
