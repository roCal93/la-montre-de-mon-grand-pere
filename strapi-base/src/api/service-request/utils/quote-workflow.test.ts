import assert from 'node:assert/strict'
import { test, beforeEach, afterEach } from 'node:test'
import { calculateQuote, createQuoteWorkflow, effectiveQuoteStatus, parseQuoteCommand } from './quote-workflow.ts'

const requestId = 'r'.repeat(24)
const interventionId = 'i'.repeat(24)
const watchId = 'w'.repeat(24)
const lines = [
  { category: 'diagnostic', label: 'Diagnostic horloger', quantity: 1, unitCents: 2000 },
  { category: 'transport', label: 'Transport aller-retour', quantity: 1, unitCents: 2000 },
  { category: 'labour', label: 'Révision', quantity: 1, unitCents: 15000 },
]
const keys = ['ATELIER_REQUESTS_ENABLED', 'RAILWAY_ENVIRONMENT_NAME'] as const
const old = keys.map(key => process.env[key])
beforeEach(() => { process.env.ATELIER_REQUESTS_ENABLED = 'true'; process.env.RAILWAY_ENVIRONMENT_NAME = 'staging' })
afterEach(() => keys.forEach((key, index) => { if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index] }))

function fixture() {
  const owner = { id: 1, email: 'atelier-a@example.invalid', blocked: false, confirmed: true, role: { name: 'Authenticated' } }
  const users = [owner, { ...owner, id: 2, email: 'atelier-b@example.invalid' }, { ...owner, id: 3, email: 'atelier-pro@example.invalid', role: { name: 'Atelier' } }]
  const request = { documentId: requestId, review_status: 'accepted', customer: owner, customer_watch: { documentId: watchId, customer: owner } }
  let intervention: any = { documentId: interventionId, request_key: requestId, request, customer: owner,
    customer_watch: request.customer_watch, reference: 'MGP-I-test', status: 'opened', workflow_version: 0 }
  let rows: any[] = []
  let events: any[] = []
  let notices: any[] = []
  let now = new Date('2026-12-31T12:00:00Z')
  const workflow = createQuoteWorkflow({
    findUser: async id => users.find(user => user.id === id),
    findRequest: async () => request,
    findIntervention: async () => intervention,
    findQuotes: async () => rows.slice().sort((a,b) => b.version - a.version),
    transaction: async work => {
      const prior = structuredClone({ intervention, rows, events, notices })
      try { return await work() } catch (error) {
        intervention = prior.intervention; rows = prior.rows; events = prior.events; notices = prior.notices
        throw error
      }
    },
    createEvent: async data => {
      if (events.some(event => event.event_key === data.event_key)) throw new Error('unique event')
      events.push(data)
    },
    createQuote: async data => {
      if (rows.some(row => row.quote_key === data.quote_key)) throw new Error('unique quote')
      rows.push({ ...data, documentId: 'q'.repeat(23) + String(rows.length + 1), request, customer: owner,
        intervention: { documentId: interventionId }, customer_watch: request.customer_watch })
    },
    updateQuote: async (id, data) => Object.assign(rows.find(row => row.documentId === id), data),
    updateIntervention: async (_id, data) => Object.assign(intervention, data),
    notify: async data => { notices.push(data) },
    clock: () => now,
  })
  function context(user: number, body?: any, strategy = 'users-permissions') {
    return { status: 200, params: { id: requestId }, state: { user: { id: user }, auth: { strategy: { name: strategy } } },
      request: { body }, set() {}, notFound() { this.status = 404 }, badRequest() { this.status = 400 },
      forbidden() { this.status = 403 }, unauthorized() { this.status = 401 } }
  }
  async function read(user: number, strategy?: string) {
    const ctx = context(user, undefined, strategy)
    const result = await workflow.readQuotes(ctx)
    return { status: ctx.status, data: result?.data }
  }
  async function command(user: number, body: any) {
    const ctx = context(user, body)
    const result = await workflow.commandQuote(ctx)
    return { status: ctx.status, data: result && 'data' in result ? result.data : undefined }
  }
  async function prepared() {
    assert.equal((await command(3, { action: 'simulate_reception', expectedVersion: 0, forfaitCents: 4000, confirmSimulation: true })).status, 200)
    assert.equal((await command(3, { action: 'diagnose', expectedVersion: 1, diagnosis: 'Une révision est envisagée.' })).status, 200)
    return command(3, { action: 'publish', expectedVersion: 2, replacesVersion: 0, lines, validityDays: 30 })
  }
  return { read, command, prepared, get rows() { return rows }, get events() { return events }, get notices() { return notices }, advance: (days: number) => { now = new Date(now.getTime() + days * 86400000) } }
}

test('integer totals, explicit diagnostic and round trip, no double deduction', () => {
  const result = calculateQuote(lines, 4000)
  assert.equal(result?.totalCents, 19000)
  assert.equal(result?.balanceCents, 15000)
  assert.equal(calculateQuote(lines.slice(0, 2), 4000)?.balanceCents, 0)
  assert.equal(calculateQuote(lines, 20000), null)
  assert.equal(calculateQuote(lines.slice(1), 0), null)
  assert.equal(calculateQuote([...lines, lines[0]], 0), null)
  assert.equal(calculateQuote([{ ...lines[0], unitCents: -1 }, lines[1]], 0), null)
  assert.equal(calculateQuote([{ ...lines[0], unitCents: 1.5 }, lines[1]], 0), null)
  assert.equal(calculateQuote([{ ...lines[0], totalCents: 0 }, lines[1]], 0), null)
})
test('strict commands and explicit confirmation', () => {
  assert.equal(parseQuoteCommand({ action: 'accept', expectedVersion: 3, quoteVersion: 1, confirmed: false }), null)
  assert.equal(parseQuoteCommand({ action: 'publish', expectedVersion: 2, replacesVersion: 0, lines, validityDays: 30, totalCents: 100 }), null)
  assert.equal(parseQuoteCommand({ action: 'simulate_reception', expectedVersion: 0, forfaitCents: 4000 }), null)
  assert.equal(parseQuoteCommand({ action: 'refuse', expectedVersion: 3, quoteVersion: 1, reason: '' })?.action, 'refuse')
})
test('owner isolation, role boundaries and unpublished diagnostic', async () => {
  const f = fixture()
  assert.equal((await f.read(2)).status, 404)
  assert.equal((await f.read(1, 'api-token')).status, 401)
  assert.equal((await f.command(1, { action: 'simulate_reception', expectedVersion: 0, forfaitCents: 4000, confirmSimulation: true })).status, 403)
  assert.equal((await f.command(3, { action: 'accept', expectedVersion: 0, quoteVersion: 1, confirmed: true })).status, 403)
  await f.command(3, { action: 'simulate_reception', expectedVersion: 0, forfaitCents: 4000, confirmSimulation: true })
  await f.command(3, { action: 'diagnose', expectedVersion: 1, diagnosis: 'Diagnostic non publié' })
  assert.equal((await f.read(1)).data?.diagnosis, null)
  assert.equal((await f.read(3)).data?.diagnosis, 'Diagnostic non publié')
})
test('revision preserves snapshot, stale decisions rejected, only current version accepted', async () => {
  const f = fixture()
  const published = await f.prepared()
  assert.equal(published.data?.quotes[0].balanceCents, 15000)
  assert.equal(published.data?.status, 'awaiting_approval')
  const reference = published.data?.quotes[0].reference
  const revised = await f.command(3, { action: 'publish', expectedVersion: 3, replacesVersion: 1, lines: [...lines.slice(0, 2), { ...lines[2], unitCents: 17000 }], validityDays: 30 })
  assert.equal(revised.data?.quotes[0].version, 2)
  assert.equal(revised.data?.quotes[0].reference, reference)
  assert.equal(revised.data?.quotes[1].status, 'replaced')
  assert.equal(revised.data?.quotes[1].totalCents, 19000)
  assert.equal((await f.command(1, { action: 'accept', expectedVersion: 4, quoteVersion: 1, confirmed: true })).status, 409)
  assert.equal((await f.command(1, { action: 'accept', expectedVersion: 3, quoteVersion: 2, confirmed: true })).status, 409)
  assert.equal((await f.command(2, { action: 'accept', expectedVersion: 4, quoteVersion: 2, confirmed: true })).status, 404)
  const accepted = await f.command(1, { action: 'accept', expectedVersion: 4, quoteVersion: 2, confirmed: true })
  assert.equal(accepted.data?.status, 'in_progress')
  assert.equal(accepted.data?.quotes[0].status, 'accepted')
  assert.equal((await f.command(1, { action: 'accept', expectedVersion: 4, quoteVersion: 2, confirmed: true })).status, 409)
  assert.equal(f.notices.length, 3)
  assert.equal(f.events.length, 5)
})
test('refusal records a reason and blocks acceptance', async () => {
  const f = fixture()
  await f.prepared()
  const result = await f.command(1, { action: 'refuse', expectedVersion: 3, quoteVersion: 1, reason: 'Retour souhaité' })
  assert.equal(result.data?.status, 'return_pending')
  assert.equal(result.data?.quotes[0].decisionNote, 'Retour souhaité')
  assert.equal(result.data?.quotes[0].status, 'refused')
  assert.equal((await f.command(1, { action: 'accept', expectedVersion: 4, quoteVersion: 1, confirmed: true })).status, 409)
})
test('expired quote cannot be approved but can be replaced', async () => {
  const f = fixture()
  await f.prepared()
  f.advance(30)
  assert.equal((await f.read(1)).data?.quotes[0].status, 'expired')
  assert.equal((await f.command(1, { action: 'accept', expectedVersion: 3, quoteVersion: 1, confirmed: true })).status, 409)
  const result = await f.command(3, { action: 'publish', expectedVersion: 3, replacesVersion: 1, lines, validityDays: 30 })
  assert.equal(result.data?.quotes[1].status, 'expired')
})
test('scope mismatch fails closed', async () => {
  const f = fixture()
  await f.prepared()
  f.rows[0].customer = { id: 2 }
  await assert.rejects(() => f.read(1), /Invalid quote scope/)
})
test('production gate denies even valid test accounts', async () => {
  const f = fixture()
  process.env.RAILWAY_ENVIRONMENT_NAME = 'production'
  assert.equal((await f.read(3)).status, 404)
})
