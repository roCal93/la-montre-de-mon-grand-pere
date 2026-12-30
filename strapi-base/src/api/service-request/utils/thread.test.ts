import assert from 'node:assert/strict'
import { test, beforeEach, afterEach } from 'node:test'
import { createThreadController } from './thread.ts'

const env = ['ATELIER_REQUESTS_ENABLED', 'RAILWAY_ENVIRONMENT_NAME'] as const
const original = env.map(key => process.env[key])
beforeEach(() => { process.env.ATELIER_REQUESTS_ENABLED = 'true'; process.env.RAILWAY_ENVIRONMENT_NAME = 'staging' })
afterEach(() => env.forEach((key, i) => { if (original[i] === undefined) delete process.env[key]; else process.env[key] = original[i] }))

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const uuid = '12345678-1234-4234-8234-123456789abc'
const userA = { id: 1, email: 'atelier-a@example.invalid', role: { name: 'Authenticated' }, confirmed: true, blocked: false }
const userB = { ...userA, id: 2, email: 'atelier-b@example.invalid' }
const pro = { ...userA, id: 3, email: 'atelier-pro@example.invalid', role: { name: 'Atelier' } }
const requestA = { documentId: A, status: 'pending', review_status: 'needs_info',
  customer: { id: 1, email: userA.email }, customer_watch: { documentId: 'watch-a', customer: { id: 1 } } }
const requestB = { documentId: B, status: 'pending', review_status: 'submitted',
  customer: { id: 2, email: userB.email }, customer_watch: { documentId: 'watch-b', customer: { id: 2 } } }
const eventA = { documentId: 'event-a', message: 'Précisez la panne', to_status: 'needs_info', createdAt: '2026-12-29T08:00:00Z',
  actor: { id: 3, email: pro.email }, transition_key: 'private' }

function setup(options: { user?: any; rows?: any[]; seed?: any[]; race?: boolean } = {}) {
  const rows = options.rows ?? [requestA, requestB]
  const messages: any[] = structuredClone(options.seed ?? [])
  const calls: any[] = []
  const users = [userA, userB, pro]
  const controller = createThreadController({
    async findUser(id) { calls.push({ op: 'user', id }); return options.user ?? users.find(user => user.id === id) },
    async findRequest(query) {
      calls.push({ op: 'request', query })
      return rows.find(row => row.documentId === query.filters.documentId.$eq)
    },
    async findMessages(query) {
      calls.push({ op: 'messages', query })
      const requestId = query.filters.request.documentId.$eq
      const customerId = query.filters.customer.id.$eq
      const before = query.filters.id?.$lt ?? Infinity
      return messages.filter(m => m.requestId === requestId && m.customer.id === customerId && m.id < before)
        .sort((a, b) => b.id - a.id).slice(0, query.limit)
    },
    async findEvents(query) {
      calls.push({ op: 'events', query })
      return query.filters.request.documentId.$eq === A ? [eventA] : []
    },
    async findMessage(query) {
      calls.push({ op: 'existing', query })
      const { submission_key, author, request, customer } = query.filters
      return messages.find(m => m.submission_key === submission_key.$eq &&
        m.author.id === author.id.$eq && m.requestId === request.documentId.$eq && m.customer.id === customer.id.$eq)
    },
    async createMessage(data) {
      calls.push({ op: 'create', data })
      const entry = { ...data, id: messages.length + 1, documentId: 'message-' + (messages.length + 1),
        requestId: data.request.connect[0].documentId, author: { id: data.author }, customer: { id: data.customer }, createdAt: '2026-12-29T08:01:00Z' }
      messages.push(entry)
      if (options.race) throw new Error('duplicate request won the unique key')
      return entry
    },
  })
  function ctx({ userId = 1, requestId = A, strategy = 'users-permissions', query = {}, body = { body: '  Merci pour votre retour.  ', submissionId: uuid } }: {
    userId?: number; requestId?: string; strategy?: string; query?: any; body?: any
  } = {}) {
    const context = {
      state: { user: { id: userId }, auth: { strategy: { name: strategy } } },
      params: { id: requestId }, query, request: { body }, status: 200, headers: {} as Record<string, string>,
      set(k: string, v: string) { context.headers[k] = v },
      notFound() { context.status = 404 },
      unauthorized() { context.status = 401 },
      forbidden() { context.status = 403 },
      badRequest() { context.status = 400 },
    }
    return context
  }
  return { controller, ctx, calls, messages }
}

test('client and professional share the same thread and see the existing decisions without duplicated writes', async () => {
  const { controller, ctx, calls, messages } = setup()
  const customer = ctx()
  const first = await controller.readThread(customer)
  assert.equal(customer.status, 200)
  assert.equal(customer.headers['Cache-Control'], 'private, no-store')
  assert.deepEqual(first?.data.decisions, [{
    id: 'event-a', kind: 'decision', author: 'professional', mine: false,
    body: 'Précisez la panne', createdAt: '2026-12-29T08:00:00Z', decision: 'needs_info',
  }])
  const staff = await controller.readThread(ctx({ userId: 3 }))
  assert.equal(staff?.data.decisions[0].mine, true)
  assert.equal(messages.length, 0)
  assert.ok(calls.every(call => call.op !== 'create'))
})

test('customer A cannot read or send in B thread and vice versa, even if storage returns a row', async () => {
  const { controller, ctx, calls, messages } = setup()
  for (const [userId, requestId] of [[1, B], [2, A]] as const) {
    const read = ctx({ userId, requestId }); await controller.readThread(read); assert.equal(read.status, 404)
    const write = ctx({ userId, requestId }); await controller.sendMessage(write); assert.equal(write.status, 404)
  }
  assert.equal(messages.length, 0)
  assert.ok(calls.every(call => ['user', 'request'].includes(call.op)))
})

test('professional can access both test customers, not a real or mismatched watch', async () => {
  const { controller, ctx } = setup()
  for (const requestId of [A, B]) {
    const c = ctx({ userId: 3, requestId })
    await controller.readThread(c)
    assert.equal(c.status, 200)
  }
  for (const row of [
    { ...requestA, customer: { id: 1, email: 'real@example.com' } },
    { ...requestA, customer_watch: null },
    { ...requestA, customer_watch: { ...requestA.customer_watch, customer: { id: 2 } } },
  ]) {
    const { controller, ctx, messages } = setup({ rows: [row] })
    const c = ctx({ userId: 3 })
    await controller.sendMessage(c)
    assert.equal(c.status, 404)
    assert.equal(messages.length, 0)
  }
})

test('disabled preview, production, API tokens, anonymous, revoked roles and unconfirmed accounts are rejected', async () => {
  for (const user of [
    { ...pro, role: { name: 'Authenticated' } }, { ...userA, confirmed: false },
    { ...userA, blocked: true }, { ...pro, email: 'atelier-admin@example.invalid' },
  ]) {
    const { controller, ctx, calls } = setup({ user })
    const c = ctx({ userId: user.id })
    await controller.sendMessage(c)
    assert.equal(c.status, 403)
    assert.ok(calls.every(call => call.op === 'user'))
  }
  const { controller, ctx, calls } = setup()
  const api = ctx({ userId: 3, strategy: 'api-token' }); await controller.readThread(api); assert.equal(api.status, 401)
  const anon = ctx({ userId: 0 }); await controller.readThread(anon); assert.equal(anon.status, 401)
  process.env.RAILWAY_ENVIRONMENT_NAME = 'production'
  const prod = ctx(); await controller.sendMessage(prod); assert.equal(prod.status, 404)
  process.env.RAILWAY_ENVIRONMENT_NAME = 'staging'
  delete process.env.ATELIER_REQUESTS_ENABLED
  const disabled = ctx(); await controller.readThread(disabled); assert.equal(disabled.status, 404)
  assert.equal(calls.length, 0)
})

test('both participants send with server-assigned identity and owner, never expose secrets', async () => {
  const { controller, ctx, messages } = setup()
  const customer = ctx()
  const sent = await controller.sendMessage(customer)
  assert.equal(customer.status, 201)
  assert.equal(sent?.data.body, 'Merci pour votre retour.')
  assert.equal(sent?.data.author, 'customer')
  assert.deepEqual(messages[0].author, { id: 1 })
  assert.deepEqual(messages[0].customer, { id: 1 })
  assert.equal('submission_key' in sent.data, false)
  const staff = ctx({ userId: 3, body: { body: 'Bien reçu', submissionId: uuid } })
  await controller.sendMessage(staff)
  assert.equal(staff.status, 201)
  assert.equal(messages[1].author_kind, 'professional')
  assert.deepEqual(messages[1].customer, { id: 1 })
  const view = await controller.readThread(ctx())
  assert.deepEqual(view?.data.messages.map(m => [m.author, m.mine]), [['professional', false], ['customer', true]])
})

test('same submission replay is idempotent; reuse for altered content conflicts', async () => {
  const { controller, ctx, messages } = setup()
  await controller.sendMessage(ctx())
  const retry = ctx()
  const res = await controller.sendMessage(retry)
  assert.equal(retry.status, 200)
  assert.equal(res?.replayed, true)
  const altered = ctx({ body: { body: 'Different', submissionId: uuid } })
  await controller.sendMessage(altered)
  assert.equal(altered.status, 409)
  assert.equal(messages.length, 1)
})

test('unique-key race returns the committed message rather than duplicating', async () => {
  const { controller, ctx, messages } = setup({ race: true })
  const c = ctx()
  const res = await controller.sendMessage(c)
  assert.equal(c.status, 200)
  assert.equal(res?.replayed, true)
  assert.equal(messages.length, 1)
})

test('forged association or author, blank/oversized body and invalid UUID rejected', async () => {
  const { controller, ctx, messages } = setup()
  for (const body of [
    { body: 'hello', submissionId: uuid, author: 3 },
    { body: 'hello', submissionId: uuid, customer: 2 },
    { body: 'hello', submissionId: uuid, author_kind: 'professional' },
    { body: 'hello', submissionId: uuid, request: B },
    { body: '   ', submissionId: uuid },
    { body: 'x'.repeat(4001), submissionId: uuid },
    { body: 'hello', submissionId: 'bad' },
  ]) {
    const c = ctx({ body }); await controller.sendMessage(c); assert.equal(c.status, 400)
  }
  assert.equal(messages.length, 0)
})

test('bounded keyset pagination ignores arbitrary filters and excludes other owner messages', async () => {
  const seed = Array.from({ length: 31 }, (_, i) => ({
    id: i + 1, requestId: A, documentId: String(i), customer: { id: 1 }, author: { id: 3 },
    author_kind: 'professional', body: 'Test', createdAt: '2026-12-29T08:00:00Z', submission_key: 'secret',
  }))
  seed.push({ ...seed[0], id: 99, customer: { id: 2 }, requestId: B })
  const { controller, ctx, calls } = setup({ seed })
  const page = await controller.readThread(ctx({ query: { populate: '*', filters: { customer: 2 }, limit: 9999 } }))
  assert.equal(page?.data.messages.length, 30)
  assert.equal(page?.data.nextBefore, '2')
  const firstQuery = calls.find(call => call.op === 'messages').query
  assert.equal(firstQuery.limit, 31)
  assert.deepEqual(firstQuery.filters, { request: { documentId: { $eq: A } }, customer: { id: { $eq: 1 } } })
  assert.equal('submission_key' in page.data.messages[0], false)
  const older = await controller.readThread(ctx({ query: { before: page.data.nextBefore } }))
  assert.equal(older?.data.messages.length, 1)
  assert.equal(older?.data.nextBefore, null)
  assert.equal(older?.data.decisions.length, 0)
  const invalid = ctx({ query: { before: ['2'] } }); await controller.readThread(invalid); assert.equal(invalid.status, 400)
})

test('same request thread persists after acceptance and remains available for follow-up after refusal', async () => {
  for (const review_status of ['accepted', 'refused']) {
    const { controller, ctx, messages } = setup({ rows: [{ ...requestA, review_status }] })
    const c = ctx()
    await controller.sendMessage(c)
    assert.equal(c.status, 201)
    assert.equal(messages[0].requestId, A)
    assert.equal((await controller.readThread(ctx({ userId: 3 })))?.data.messages.length, 1)
  }
})
