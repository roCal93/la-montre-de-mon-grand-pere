import assert from 'node:assert/strict'
import { test, beforeEach, afterEach } from 'node:test'
import { createProfessionalReader } from './professional-reader.ts'
import { REQUEST_STATUSES } from './submission.ts'

const keys = ['ATELIER_REQUESTS_ENABLED', 'RAILWAY_ENVIRONMENT_NAME'] as const
const old = keys.map(k => process.env[k])
beforeEach(() => { process.env.ATELIER_REQUESTS_ENABLED = 'true'; process.env.RAILWAY_ENVIRONMENT_NAME = 'staging' })
afterEach(() => keys.forEach((k, i) => { if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i] }))
const id = 'aaaaaaaaaaaaaaaaaaaaaaaa', watchId = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const initial = {
  documentId: id, status: 'pending', type: 'reparation', description: 'Test watch',
  customer: { id: 2, email: 'atelier-b@example.invalid' },
  customer_watch: { documentId: watchId, customer: { id: 2 }, reference: 'watch' },
}
const pro = { id: 3, email: 'atelier-pro@example.invalid', confirmed: true, blocked: false, role: { name: 'Atelier' } }

function setup(options: { row?: any; user?: any; failIntervention?: boolean; failUpdate?: boolean } = {}) {
  let row = structuredClone(options.row ?? initial)
  let events: any[] = [], interventions: any[] = []
  let reads = 0
  const reader = createProfessionalReader({
    statuses: REQUEST_STATUSES,
    findUser: async () => options.user ?? pro,
    documents: () => ({
      findMany: async () => [row],
      findFirst: async () => { reads++; return row },
    }),
    workflow: {
      async transaction(work) {
        const before = structuredClone({ row, events, interventions })
        try { return await work() }
        catch (err) { row = before.row; events = before.events; interventions = before.interventions; throw err }
      },
      async createEvent(data) {
        if (events.some(event => event.transition_key === data.transition_key)) throw new Error('unique constraint')
        events.push(data)
      },
      async createIntervention(data) {
        if (options.failIntervention) throw new Error('intervention failed')
        if (interventions.some(entry => entry.request_key === data.request_key)) throw new Error('unique constraint')
        const entry = { ...data, documentId: 'cccccccccccccccccccccccc' }
        interventions.push(entry)
        return entry
      },
      async updateRequest(_documentId, data) {
        if (options.failUpdate) throw new Error('update failed')
        row = { ...row, ...data }
      },
      async findEvents() { return events },
      async findIntervention() { return interventions[0] ?? null },
    },
  })
  function ctx(body: any = { action: 'accept', message: 'Test prise en charge', expectedVersion: 0 }, userId = 3, strategy = 'users-permissions') {
    const context = {
      state: { user: { id: userId }, auth: { strategy: { name: strategy } } },
      request: { body }, params: { id }, query: {}, status: 200, set() {},
      unauthorized() { context.status = 401 },
      forbidden() { context.status = 403 },
      notFound() { context.status = 404 },
      badRequest() { context.status = 400 },
    }
    return context
  }
  return { reader, ctx, snapshot: () => ({ row, events, interventions, reads }) }
}

test('acceptance atomically opens exactly one intervention and preserves legacy status', async () => {
  const { reader, ctx, snapshot } = setup()
  const res = await reader.proReview(ctx())
  assert.equal(res?.data.status, 'accepted')
  const { row, events, interventions } = snapshot()
  assert.equal(row.status, 'pending')
  assert.equal(row.review_status, 'accepted')
  assert.equal(row.review_version, 1)
  assert.equal(events.length, 1)
  assert.equal(events[0].actor, 3)
  assert.equal(events[0].transition_key, `${id}:1`)
  assert.equal(interventions[0].request_key, id)
  assert.equal(interventions[0].customer, 2)
  assert.deepEqual(interventions[0].customer_watch, { connect: [{ documentId: watchId }] })
  assert.equal(interventions[0].status, 'opened')
  const detail = await reader.proDetail(ctx())
  assert.equal(detail?.data.review?.status, 'accepted')
  assert.equal(detail?.data.intervention?.reference, interventions[0].reference)
  assert.equal(detail?.data.history?.length, 1)
  assert.equal('transition_key' in detail.data.history[0], false)
})

test('requesting a complement then accepting preserves history; repeated complement forbidden', async () => {
  const { reader, ctx, snapshot } = setup()
  await reader.proReview(ctx({ action: 'request_info', message: 'Photo du cadran', expectedVersion: 0 }))
  assert.equal(snapshot().row.review_status, 'needs_info')
  assert.equal(snapshot().interventions.length, 0)
  const repeat = ctx({ action: 'request_info', message: 'Autre photo', expectedVersion: 1 })
  await reader.proReview(repeat)
  assert.equal(repeat.status, 409)
  await reader.proReview(ctx({ action: 'accept', message: 'Demande acceptée', expectedVersion: 1 }))
  assert.equal(snapshot().row.review_status, 'accepted')
  assert.equal(snapshot().events.length, 2)
  assert.equal(snapshot().interventions.length, 1)
})

test('refusal closes request without creating an intervention', async () => {
  const { reader, ctx, snapshot } = setup()
  await reader.proReview(ctx({ action: 'refuse', message: 'Équipement indisponible', expectedVersion: 0 }))
  assert.equal(snapshot().row.review_status, 'refused')
  assert.equal(snapshot().interventions.length, 0)
  const second = ctx({ action: 'accept', message: 'Double demande', expectedVersion: 1 })
  await reader.proReview(second)
  assert.equal(second.status, 409)
  assert.equal(snapshot().events.length, 1)
})

test('stale and replayed decisions never create duplicates', async () => {
  const { reader, ctx, snapshot } = setup()
  await reader.proReview(ctx())
  const replay = ctx()
  await reader.proReview(replay)
  assert.equal(replay.status, 409)
  assert.equal(snapshot().interventions.length, 1)
  assert.equal(snapshot().events.length, 1)
})

test('failed intervention or request update rolls back all writes', async () => {
  for (const options of [{ failIntervention: true }, { failUpdate: true }]) {
    const { reader, ctx, snapshot } = setup(options)
    await assert.rejects(reader.proReview(ctx()))
    assert.equal(snapshot().row.review_status, undefined)
    assert.equal(snapshot().events.length, 0)
    assert.equal(snapshot().interventions.length, 0)
  }
})

test('customers, disabled professional, api tokens, and production are blocked', async () => {
  for (const user of [
    { ...pro, email: 'atelier-a@example.invalid' }, { ...pro, email: 'atelier-b@example.invalid' },
    { ...pro, confirmed: false }, { ...pro, role: { name: 'Authenticated' } },
  ]) {
    const { reader, ctx, snapshot } = setup({ user })
    const a = ctx(); await reader.proReview(a)
    assert.equal(a.status, 403); assert.equal(snapshot().reads, 0)
  }
  const { reader, ctx, snapshot } = setup()
  const api = ctx(undefined, 3, 'api-token'); await reader.proReview(api); assert.equal(api.status, 401)
  process.env.RAILWAY_ENVIRONMENT_NAME = 'production'
  const prod = ctx(); await reader.proReview(prod); assert.equal(prod.status, 404)
  assert.equal(snapshot().reads, 0)
})

test('non-test customer, legacy or mismatched private watch cannot be reviewed', async () => {
  for (const row of [
    { ...initial, customer: { id: 2, email: 'real@example.com' } },
    { ...initial, customer_watch: null },
    { ...initial, customer_watch: { ...initial.customer_watch, customer: { id: 7 } } },
  ]) {
    const { reader, ctx, snapshot } = setup({ row })
    const a = ctx(); await reader.proReview(a)
    assert.ok([404,409].includes(a.status))
    assert.equal(snapshot().events.length, 0)
  }
})

test('invalid decisions and forged customer/status/actor fields are rejected', async () => {
  const { reader, ctx, snapshot } = setup()
  for (const body of [
    { action: 'accept', message: '', expectedVersion: 0 },
    { action: 'complete', message: 'test', expectedVersion: 0 },
    { action: 'accept', message: 'test', expectedVersion: '0' },
    { action: 'accept', message: 'test', expectedVersion: 0, customer: 99 },
    { action: 'accept', message: 'test', expectedVersion: 0, actor: 1 },
    { action: 'accept', message: 'test', expectedVersion: 0, status: 'completed' },
  ]) {
    const a = ctx(body); await reader.proReview(a); assert.equal(a.status, 400)
  }
  assert.equal(snapshot().reads, 0)
})
