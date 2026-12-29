import assert from 'node:assert/strict'
import { test, beforeEach, afterEach } from 'node:test'
import { createProfessionalReader } from './professional-reader.ts'
import { REQUEST_STATUSES } from './submission.ts'

const env = ['ATELIER_REQUESTS_ENABLED', 'RAILWAY_ENVIRONMENT_NAME'] as const
const previous = env.map(key => process.env[key])
beforeEach(() => {
  process.env.ATELIER_REQUESTS_ENABLED = 'true'
  process.env.RAILWAY_ENVIRONMENT_NAME = 'staging'
})
afterEach(() => env.forEach((key, i) => {
  if (previous[i] === undefined) delete process.env[key]
  else process.env[key] = previous[i]
}))

const id = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const pro = { id: 3, email: 'atelier-pro@example.invalid', blocked: false, confirmed: true, role: { name: 'Atelier' } }
const row = {
  documentId: id, type: 'reparation', status: 'pending', description: 'Test Omega',
  customer: { id: 2, email: 'atelier-b@example.invalid', username: 'B', password: 'secret' },
  customer_watch: { documentId: 'bbbbbbbbbbbbbbbbbbbbbbbb', reference: 'MGP-M-TEST', marque: 'Omega', calibre: '601', customer: { id: 2 }, order: 'private' },
  submission_hash: 'private', photos: ['private'],
}

function setup({ user = pro as any, rows = [row] as any[] } = {}) {
  const calls: any[] = []
  const reader = createProfessionalReader({
    statuses: REQUEST_STATUSES,
    async findUser(userId) { calls.push({ userId }); return user },
    documents: () => ({
      async findMany(query) { calls.push(query); return rows },
      async findFirst(query) { calls.push(query); return rows[0] ?? null },
    }),
  })
  function ctx(userId: number | undefined = 3, strategy = 'users-permissions', query: any = {}, documentId = id) {
    const context = {
      state: { user: userId === undefined ? undefined : { id: userId, role: { name: 'Atelier' } }, auth: { strategy: { name: strategy } } },
      query, params: { id: documentId }, status: 200, headers: {} as Record<string, string>,
      set(k: string, v: string) { context.headers[k] = v },
      notFound() { context.status = 404 },
      unauthorized() { context.status = 401 },
      forbidden() { context.status = 403 },
      badRequest() { context.status = 400 },
    }
    return context
  }
  return { reader, calls, ctx }
}

test('disabled and production environment fail closed without queries', async () => {
  const { reader, calls, ctx } = setup()
  process.env.RAILWAY_ENVIRONMENT_NAME = 'production'
  const a = ctx()
  await reader.proList(a)
  assert.equal(a.status, 404)
  process.env.RAILWAY_ENVIRONMENT_NAME = 'staging'
  delete process.env.ATELIER_REQUESTS_ENABLED
  const b = ctx()
  await reader.proDetail(b)
  assert.equal(b.status, 404)
  assert.equal(calls.length, 0)
})

test('API tokens and anonymous identities are rejected', async () => {
  const { reader, calls, ctx } = setup()
  for (const c of [ctx(3, 'api-token'), ctx(0)]) {
    await reader.proList(c)
    assert.equal(c.status, 401)
  }
  assert.equal(calls.length, 0)
})

test('both customer identities, wrong role, blocked/unconfirmed professional and legacy admin denied', async () => {
  for (const user of [
    { ...pro, email: 'atelier-a@example.invalid' },
    { ...pro, email: 'atelier-b@example.invalid' },
    { ...pro, role: { name: 'Authenticated' } },
    { ...pro, blocked: true },
    { ...pro, confirmed: false },
    { ...pro, email: 'atelier-admin@example.invalid', role: { name: 'Admin' } },
  ]) {
    const { reader, calls, ctx } = setup({ user })
    for (const action of [reader.proList, reader.proDetail]) {
      const c = ctx()
      await action(c)
      assert.equal(c.status, 403)
    }
    assert.deepEqual(calls, [{ userId: 3 }, { userId: 3 }])
  }
})

test('list uses only bounded fixed query with allowlisted filters and projection', async () => {
  const { reader, calls, ctx } = setup()
  const c = ctx(3, 'users-permissions', { status: 'pending', page: '2', populate: '*', filters: { customer: 'attacker' }, limit: 100000 })
  const result = await reader.proList(c)
  assert.equal(c.status, 200)
  assert.equal(c.headers['Cache-Control'], 'private, no-store')
  assert.deepEqual(calls[1].filters, { customer: { email: { $in: ['atelier-a@example.invalid', 'atelier-b@example.invalid'] } }, status: { $eq: 'pending' } })
  assert.equal(calls[1].start, 25)
  assert.equal(calls[1].limit, 26)
  assert.deepEqual(result, {
    data: [{
      documentId: id, type: 'reparation', description: 'Test Omega', status: 'pending',
      review: { status: 'submitted', version: 0, response: null, canReview: true },
      customer: { email: 'atelier-b@example.invalid', username: 'B' },
      customer_watch: { documentId: 'bbbbbbbbbbbbbbbbbbbbbbbb', reference: 'MGP-M-TEST', marque: 'Omega', calibre: '601' },
      watch_file: null,
    }], meta: { page: 2, hasMore: false },
  })
})

test('list limits output to 25 and reports another page', async () => {
  const { reader, ctx } = setup({ rows: Array(26).fill(row) })
  const result = await reader.proList(ctx())
  assert.equal(result?.data.length, 25)
  assert.equal(result?.meta.hasMore, true)
})

test('invalid status, page and document id rejected before reading requests', async () => {
  const { reader, ctx, calls } = setup()
  for (const query of [{ status: ['pending'] }, { status: 'unknown' }, { page: '-1' }, { page: '9999999' }]) {
    const c = ctx(3, 'users-permissions', query)
    await reader.proList(c)
    assert.equal(c.status, 400)
  }
  const c = ctx(3, 'users-permissions', {}, '../users')
  await reader.proDetail(c)
  assert.equal(c.status, 404)
  assert.ok(calls.every(call => 'userId' in call))
})

test('detail only reads test customers, and hides mismatched watch relationship', async () => {
  const { reader, ctx, calls } = setup({ rows: [{ ...row, customer_watch: { ...row.customer_watch, customer: { id: 999 } } }] })
  const result = await reader.proDetail(ctx())
  assert.deepEqual(calls[1].filters, { documentId: { $eq: id }, customer: { email: { $in: ['atelier-a@example.invalid', 'atelier-b@example.invalid'] } } })
  assert.equal(result?.data.customer_watch, null)
})

test('non-test customer and missing request never returned even if query unexpectedly returns a real customer', async () => {
  for (const rows of [[], [{ ...row, customer: { ...row.customer, email: 'real@example.com' } }]]) {
    const { reader, ctx } = setup({ rows })
    const c = ctx()
    await reader.proDetail(c)
    assert.equal(c.status, 404)
    assert.deepEqual((await reader.proList(ctx()))?.data, [])
  }
})
