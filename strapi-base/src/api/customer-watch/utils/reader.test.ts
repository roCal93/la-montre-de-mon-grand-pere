import assert from 'node:assert/strict'
import { test, beforeEach, afterEach } from 'node:test'
import { createReader } from './reader.ts'

const originalFlag = process.env.ATELIER_REQUESTS_ENABLED
beforeEach(() => { process.env.ATELIER_REQUESTS_ENABLED = 'true' })
afterEach(() => {
  if (originalFlag === undefined) delete process.env.ATELIER_REQUESTS_ENABLED
  else process.env.ATELIER_REQUESTS_ENABLED = originalFlag
})

const watchA = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const watchB = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const watchRows = [
  { documentId: watchA, reference: 'A', marque: 'Eterna', customer: { id: 1 }, order: { secret: 'x' } },
  { documentId: watchB, reference: 'B', marque: 'Omega', customer: { id: 2 }, order: { secret: 'y' } },
]
const requestRows = [
  { documentId: 'r1', type: 'reparation', status: 'pending', description: 'Test A', customer: { id: 1 }, customer_watch: { documentId: watchA }, submission_key: 'private' },
  { documentId: 'r2', type: 'nettoyage', status: 'pending', description: 'Test A2', customer: { id: 1 }, customer_watch: { documentId: watchA } },
  { documentId: 'r3', type: 'reparation', status: 'pending', description: 'Test B', customer: { id: 2 }, customer_watch: { documentId: watchB } },
  { documentId: 'bad', type: 'reparation', status: 'pending', description: 'Wrongly linked', customer: { id: 2 }, customer_watch: { documentId: watchA } },
]

function setup() {
  const calls: Array<{ uid: string; query: any }> = []
  const reader = createReader(uid => ({
    async findMany(query) {
      calls.push({ uid, query })
      const owner = query.filters.customer.id.$eq
      const watch = query.filters.customer_watch?.documentId.$eq
      return uid.includes('customer-watch')
        ? watchRows.filter(row => row.customer.id === owner)
        : requestRows.filter(row => row.customer.id === owner && row.customer_watch.documentId === watch)
    },
    async findFirst(query) {
      calls.push({ uid, query })
      return watchRows.find(row => row.customer.id === query.filters.customer.id.$eq && row.documentId === query.filters.documentId.$eq)
    },
  }))
  function ctx(id?: number, documentId?: string) {
    return {
      state: { user: id === undefined ? undefined : { id } },
      params: { id: documentId }, query: { populate: '*', filters: { customer: { id: 2 } } },
      set() {}, unauthorized: () => ({ status: 401 }), notFound: () => ({ status: 404 }),
    }
  }
  return { reader, ctx, calls }
}

test('private watch reads are disabled unless enabled', async () => {
  const { reader, ctx, calls } = setup()
  delete process.env.ATELIER_REQUESTS_ENABLED
  assert.deepEqual(await reader.mine(ctx(1)), { status: 404 })
  assert.equal(calls.length, 0)
})

test('anonymous and invalid user are rejected without querying the DB', async () => {
  const { reader, ctx, calls } = setup()
  assert.deepEqual(await reader.mine(ctx()), { status: 401 })
  assert.deepEqual(await reader.mineOne(ctx(0, watchA)), { status: 401 })
  assert.equal(calls.length, 0)
})

test('list is scoped to ownership and projects only allowed fields', async () => {
  const { reader, ctx, calls } = setup()
  assert.deepEqual(await reader.mine(ctx(1)), { data: [{ documentId: watchA, reference: 'A', marque: 'Eterna' }] })
  assert.deepEqual(calls[0].query.filters, { customer: { id: { $eq: 1 } } })
  assert.equal('populate' in calls[0].query, false)
})

test('detail for another owner is 404 and does not query history', async () => {
  const { reader, ctx, calls } = setup()
  assert.deepEqual(await reader.mineOne(ctx(2, watchA)), { status: 404 })
  assert.equal(calls.length, 1)
})

test('owned detail returns only that watch and its own customer requests', async () => {
  const { reader, ctx, calls } = setup()
  const result = await reader.mineOne(ctx(1, watchA))
  assert.deepEqual(result, {
    data: {
      documentId: watchA, reference: 'A', marque: 'Eterna',
      requests: [
        { documentId: 'r1', type: 'reparation', status: 'pending', description: 'Test A' },
        { documentId: 'r2', type: 'nettoyage', status: 'pending', description: 'Test A2' },
      ],
    },
  })
  assert.deepEqual(calls[1].query.filters, {
    customer: { id: { $eq: 1 } }, customer_watch: { documentId: { $eq: watchA } },
  })
})

test('invalid watch identifier rejected before database access', async () => {
  const { reader, ctx, calls } = setup()
  assert.deepEqual(await reader.mineOne(ctx(1, '../users')), { status: 404 })
  assert.equal(calls.length, 0)
})
