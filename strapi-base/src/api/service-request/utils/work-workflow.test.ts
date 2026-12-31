import assert from 'node:assert/strict'
import { test, beforeEach, afterEach } from 'node:test'
import { registerHooks } from 'node:module'
// Resolve the extensionless production import when exercising TS directly in Node.
const hook = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === './quote-workflow' ? './quote-workflow.ts' : specifier, context)
} })
const { createWorkWorkflow, parseWorkCommand, canTransition, parseMeasurements, validPhotoInput } = await import('./work-workflow.ts')
hook.deregister()

const keys = ['ATELIER_REQUESTS_ENABLED', 'RAILWAY_ENVIRONMENT_NAME'] as const
const old = keys.map(key => process.env[key])
beforeEach(() => { process.env.ATELIER_REQUESTS_ENABLED = 'true'; process.env.RAILWAY_ENVIRONMENT_NAME = 'staging' })
afterEach(() => keys.forEach((key, index) => { if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index] }))
const requestId = 'r'.repeat(24), watchId = 'w'.repeat(24), interventionId = 'i'.repeat(24)
function fixture(accepted = true) {
  const owner = { id: 1, email: 'atelier-a@example.invalid', confirmed: true, blocked: false, role: { name: 'Authenticated' } }
  const users = [owner, { ...owner, id: 2, email: 'atelier-b@example.invalid' }, { ...owner, id: 3, email: 'atelier-pro@example.invalid', role: { name: 'Atelier' } }]
  const watch = { documentId: watchId, customer: owner }
  const request = { documentId: requestId, customer: owner, customer_watch: watch, review_status: 'accepted' }
  let i: any = { documentId: interventionId, request_key: requestId, request, customer: owner, customer_watch: watch,
    status: accepted ? 'in_progress' : 'return_pending', preview_received_at: '2026-12-31T12:00:00Z', work_version: 0 }
  const quote = { documentId: 'q'.repeat(24), reference: 'MGP-D-test', version: 1, status: accepted ? 'accepted' : 'refused',
    decided_at: '2026-12-31T12:00:00Z', request, intervention: { documentId: interventionId }, customer: owner, customer_watch: watch,
    lines: [{ category: 'diagnostic', label: 'Diagnostic', quantity: 1, unitCents: 2000 }, { category: 'transport', label: 'Transport', quantity: 1, unitCents: 2000 }], forfait_cents: 4000, total_cents: 4000, balance_cents: 0, currency: 'EUR' }
  let rows: any[] = []
  const workflow = createWorkWorkflow({
    findUser: async id => users.find(user => user.id === id),
    findRequest: async () => request, findIntervention: async () => i,
    findQuotes: async () => [quote], findEntries: async () => rows,
    findPhoto: async query => rows.find(row => row.documentId === query.filters.documentId.$eq),
    sanitizePhoto: async value => value === jpeg ? value : null,
    createEntry: async data => {
      if (rows.some(row => row.entry_key === data.entry_key)) throw new Error('unique key')
      rows.push({ ...data, documentId: 'e'.repeat(21) + String(data.sequence).padStart(3, '0'), request, intervention: { documentId: interventionId }, customer: owner, customer_watch: watch })
    },
    updateIntervention: async (_id, data) => Object.assign(i, data),
    transaction: async work => {
      const prior = structuredClone({ i, rows })
      try { return await work() } catch (error) { i = prior.i; rows = prior.rows; throw error }
    },
    clock: () => new Date('2026-12-31T12:00:00Z'),
  })
  function ctx(user: number, body?: any) {
    return { status: 200, params: { id: requestId }, state: { user: { id: user }, auth: { strategy: { name: 'users-permissions' } } },
      request: { body }, set() {}, notFound() { this.status = 404 }, badRequest() { this.status = 400 },
      forbidden() { this.status = 403 }, unauthorized() { this.status = 401 } }
  }
  async function read(user: number) {
    const context = ctx(user)
    const result = await workflow.readWork(context)
    return { status: context.status, data: result?.data }
  }
  async function command(user: number, body: any) {
    const context = ctx(user, body)
    const result = await workflow.commandWork(context)
    return { status: context.status, data: result && 'data' in result ? result.data : undefined }
  }
  async function photo(user: number, entryId: string) {
    const context: any = ctx(user)
    context.params.entryId = entryId
    await workflow.readWorkPhoto(context)
    return { status: context.status, body: context.body }
  }
  return { read, command, photo, get rows() { return rows }, quote }
}
const operation = { action: 'record', kind: 'operation', label: 'Nettoyage', detail: 'Nettoyage effectué', shared: true, expectedVersion: 0 }
const trans = (next: string, version: number) => ({ action: 'transition', next, expectedVersion: version })

test('rejects shared notes, arbitrary fields, non-realized control without explicit result', () => {
  assert.equal(parseWorkCommand({ ...operation, price: 20 }), null)
  assert.equal(parseWorkCommand({ ...operation, kind: 'note' }), null)
  assert.equal(parseWorkCommand({ ...operation, kind: 'control' }), null)
  assert.equal(parseWorkCommand({ ...operation, kind: 'control', outcome: 'not_performed' })?.action, 'record')
  assert.equal(parseWorkCommand({ ...operation, outcome: 'pass' }), null)
  assert.equal(parseWorkCommand(trans('completed', 0)), null)
})
test('requires accepted quote and owner; only pro can write', async () => {
  const f = fixture()
  assert.equal((await f.read(2)).status, 404)
  assert.equal((await f.command(1, operation)).status, 403)
  const refused = fixture(false)
  assert.equal((await refused.read(1)).status, 404)
  assert.equal((await refused.command(3, operation)).status, 404)
  f.quote.status = 'refused'
  assert.equal((await f.command(3, operation)).status, 404)
})
test('private by default, note never disclosed; no client metadata for private rows', async () => {
  const f = fixture()
  assert.equal((await f.command(3, operation)).status, 200)
  assert.equal((await f.command(3, { ...operation, expectedVersion: 1, kind: 'note', shared: false, label: 'Interne', detail: 'Coût fournisseur' })).status, 200)
  assert.equal((await f.command(3, { ...operation, expectedVersion: 2, shared: false, label: 'Opération non partagée' })).status, 200)
  const pro = await f.read(3), customer = await f.read(1)
  assert.equal(pro.data?.entries.length, 3)
  assert.equal(customer.data?.entries.length, 1)
  assert.equal(customer.data?.entries[0].label, 'Nettoyage')
  assert.equal('workVersion' in (customer.data ?? {}), false)
  assert.equal('sequence' in (customer.data?.entries[0] ?? {}), false)
  assert.equal(JSON.stringify(customer).includes('Coût fournisseur'), false)
})
test('waiting for parts, stale writes and QC transitions are enforced', async () => {
  const f = fixture()
  assert.equal((await f.command(3, trans('quality_control', 0))).status, 409)
  assert.equal((await f.command(3, trans('awaiting_part', 0))).data?.status, 'awaiting_part')
  assert.equal((await f.command(3, { ...operation, expectedVersion: 1 })).status, 409)
  assert.equal((await f.command(3, trans('in_progress', 1))).data?.status, 'in_progress')
  assert.equal((await f.command(3, operation)).status, 409)
  assert.equal((await f.command(3, { ...operation, expectedVersion: 2 })).status, 200)
  assert.equal((await f.command(3, trans('quality_control', 3))).data?.status, 'quality_control')
  assert.equal((await f.command(3, { ...operation, expectedVersion: 4 })).status, 409)
  const check = await f.command(3, { ...operation, expectedVersion: 4, kind: 'control', outcome: 'not_performed', label: 'Étanchéité', detail: 'Équipement non disponible' })
  assert.equal(check.data?.entries.at(-1)?.outcome, 'not_performed')
  assert.equal((await f.command(3, trans('in_progress', 5))).data?.status, 'in_progress')
  assert.equal(canTransition('quality_control', 'awaiting_part', true), false)
})
test('cross-linked data is rejected and production stays closed', async () => {
  const f = fixture()
  await f.command(3, operation)
  f.rows[0].customer = { id: 2 }
  await assert.rejects(() => f.read(1), /Invalid intervention journal/)
  process.env.RAILWAY_ENVIRONMENT_NAME = 'production'
  assert.equal((await f.read(3)).status, 404)
})

const measurements = {
  phase: 'before', measuredOn: '2026-12-31', frequency: 18000, liftAngle: 52, conditions: 'Remontage complet',
  rows: [{ position: 'CB', rate: 3, amplitude: 255, beatError: 0.2 }, { position: 'CH', rate: 0, amplitude: 260, beatError: null }],
}
test('measurements preserve real zero and missing fields, canonical position order', () => {
  const result = parseMeasurements(measurements)
  assert.equal(result?.rows[0].position, 'CH')
  assert.equal(result?.rows[0].rate, 0)
  assert.equal(result?.rows[0].beatError, null)
  assert.equal(result?.rows.length, 2)
  assert.equal(parseMeasurements({ ...measurements, rows: [] }), null)
  assert.equal(parseMeasurements({ ...measurements, measuredOn: '2026-02-31' }), null)
  assert.equal(parseMeasurements({ ...measurements, frequency: 18000.1 }), null)
  assert.equal(parseMeasurements({ ...measurements, phase: 'unknown' }), null)
  assert.equal(parseMeasurements({ ...measurements, rows: [...measurements.rows, measurements.rows[0]] }), null)
  assert.equal(parseMeasurements({ ...measurements, rows: [{ position: 'CH', rate: null, amplitude: null, beatError: null }] }), null)
  assert.equal(parseMeasurements({ ...measurements, rows: [{ ...measurements.rows[0], rate: Infinity }] }), null)
  assert.equal(parseMeasurements({ ...measurements, rows: [{ ...measurements.rows[0], beatError: -1 }] }), null)
  assert.equal(parseMeasurements({ ...measurements, rows: [{ ...measurements.rows[0], rate: '1' }] }), null)
  assert.equal(parseMeasurements({ ...measurements, rows: [{ ...measurements.rows[0], conformity: 'passed' }] }), null)
})
test('chronometry remains private unless explicitly shared and only the owner can read', async () => {
  const f = fixture()
  const command = { action: 'record_measurement', expectedVersion: 0, shared: false, measurements }
  assert.equal((await f.command(1, command)).status, 403)
  const privateEntry = await f.command(3, command)
  assert.equal(privateEntry.status, 200)
  assert.equal(privateEntry.data?.entries[0].measurements?.rows[0].rate, 0)
  assert.equal((await f.read(1)).data?.entries.length, 0)
  assert.equal((await f.command(3, { ...command, expectedVersion: 1, shared: true })).status, 200)
  const result = await f.read(1)
  assert.equal(result.data?.entries.length, 1)
  assert.equal(result.data?.entries[0].measurements?.rows[1].amplitude, 255)
  assert.equal((await f.read(2)).status, 404)
  assert.equal((await f.command(3, command)).status, 409)
})
test('after-intervention measurement requires QC; waiting for parts blocks writes', async () => {
  const f = fixture()
  const command = { action: 'record_measurement', expectedVersion: 0, shared: true, measurements: { ...measurements, phase: 'after' } }
  assert.equal((await f.command(3, command)).status, 409)
  assert.equal((await f.command(3, trans('awaiting_part', 0))).status, 200)
  assert.equal((await f.command(3, { ...command, expectedVersion: 1, measurements })).status, 409)
  await f.command(3, trans('in_progress', 1))
  await f.command(3, { ...operation, expectedVersion: 2 })
  await f.command(3, trans('quality_control', 3))
  const result = await f.command(3, { ...command, expectedVersion: 4 })
  assert.equal(result.status, 200)
  assert.equal(result.data?.entries.at(-1)?.measurements?.phase, 'after')
})
test('malformed stored measurement fails closed', async () => {
  const f = fixture()
  await f.command(3, { action: 'record_measurement', expectedVersion: 0, shared: true, measurements })
  f.rows[0].measurements.conditions = { sensitive: 'invalid' }
  await assert.rejects(() => f.read(1), /Invalid intervention journal/)
})

// Tiny byte fixture for authorization tests. Real decoding is performed by the existing sharp sanitizer.
const jpeg = Buffer.from([255,216,255,224,1,2,3,4,5,6,255,217]).toString('base64')
const photoCommand = { action: 'record_photo', expectedVersion: 0, phase: 'during', label: 'Mouvement', detail: 'Photo de test', shared: false, photo: jpeg }
test('work photo validates bounded JPEG and rejects caller-supplied storage fields', () => {
  assert.equal(validPhotoInput(jpeg), true)
  assert.equal(validPhotoInput('data:image/jpeg;base64,' + jpeg), false)
  assert.equal(validPhotoInput('/9j/' + 'A'.repeat(500000)), false)
  assert.equal(parseWorkCommand({ ...photoCommand, photo_content: jpeg }), null)
  assert.equal(parseWorkCommand({ ...photoCommand, phase: 'unknown' }), null)
})
test('unshared work photo cannot be fetched even by the owner; public journal never contains blob', async () => {
  const f = fixture()
  assert.equal((await f.command(1, photoCommand)).status, 403)
  const result = await f.command(3, photoCommand)
  assert.equal(result.status, 200)
  const id = result.data?.entries[0].id!
  assert.equal(result.data?.entries[0].photoPhase, 'during')
  assert.equal(JSON.stringify(result).includes(jpeg), false)
  assert.equal((await f.read(1)).data?.entries.length, 0)
  assert.equal((await f.photo(1, id)).status, 404)
  assert.equal((await f.photo(2, id)).status, 404)
  assert.deepEqual((await f.photo(3, id)).body, Buffer.from(jpeg,'base64'))
  const shared = await f.command(3, { ...photoCommand, expectedVersion: 1, shared: true })
  const sharedId = shared.data?.entries[1].id!
  assert.equal((await f.read(1)).data?.entries.length, 1)
  assert.deepEqual((await f.photo(1, sharedId)).body, Buffer.from(jpeg, 'base64'))
  assert.equal((await f.photo(2, sharedId)).status, 404)
  assert.equal(JSON.stringify(await f.read(1)).includes(jpeg), false)
})
test('invalid sanitizer result, phase and 16-photo cap do not advance the journal', async () => {
  const f = fixture()
  assert.equal((await f.command(3, { ...photoCommand, photo: '/9j/AAAAAAAAAAAA' })).status, 400)
  assert.equal((await f.command(3, { ...photoCommand, phase: 'after' })).status, 409)
  for (let n = 0; n < 16; n++) assert.equal((await f.command(3, { ...photoCommand, expectedVersion: n })).status, 200)
  assert.equal((await f.command(3, { ...photoCommand, expectedVersion: 16 })).status, 409)
  assert.equal(f.rows.length, 16)
})


const qc = (expectedVersion: number, outcome: string, label = 'Remontage') =>
  ({ ...operation, expectedVersion, kind: 'control', outcome, label, detail: 'Contrôle de test' })
const finalize = (expectedVersion: number) => ({ action: 'finalize', expectedVersion, report: 'Révision terminée. Étanchéité non testée.', confirmSimulation: true })
const simulateReturn = (expectedVersion: number) => ({ action: 'simulate_return', expectedVersion, carrier: 'Transporteur fictif', tracking: 'TEST-123', confirmSimulation: true })
const simulateDelivery = (expectedVersion: number) => ({ action: 'simulate_delivery', expectedVersion, confirmSimulation: true })

test('QC gate, protected report, exact simulated balance, return, delivery and preserved history', async () => {
  const f = fixture()
  f.quote.lines.push({ category: 'labour', label: 'Révision', quantity: 1, unitCents: 15000 })
  f.quote.total_cents = 19000; f.quote.balance_cents = 15000
  assert.equal((await f.command(3, finalize(0))).status, 409)
  await f.command(3, operation)
  await f.command(3, trans('quality_control', 1))
  assert.equal((await f.command(3, finalize(2))).status, 409)
  await f.command(3, qc(2, 'fail'))
  await f.command(3, qc(3, 'pass', 'Mise à l’heure'))
  assert.equal((await f.command(3, finalize(4))).status, 409)
  await f.command(3, qc(4, 'pass'))
  await f.command(3, qc(5, 'not_performed', 'Étanchéité'))
  const finalPhoto = await f.command(3, { ...photoCommand, expectedVersion: 6, phase: 'after', shared: true })
  const photoId = finalPhoto.data!.entries.at(-1)!.id
  assert.equal((await f.command(1, finalize(7))).status, 403)
  const report = await f.command(3, finalize(7))
  assert.equal(report.status, 200)
  assert.equal(report.data?.status, 'report_ready')
  assert.equal(report.data?.completion?.balanceCents, 15000)
  assert.equal((await f.command(3, { ...operation, expectedVersion: 8 })).status, 409)
  assert.equal((await f.command(3, simulateReturn(8))).status, 409)
  const reportId = report.data!.completion!.reportId
  const payment = { action: 'simulate_balance', expectedVersion: 0, reportId, confirmSimulation: true }
  assert.equal((await f.command(2, payment)).status, 404)
  assert.equal((await f.command(3, payment)).status, 403)
  assert.equal((await f.command(1, { ...payment, amountCents: 1 })).status, 400)
  const paid = await f.command(1, payment)
  assert.equal(paid.data?.completion?.balanceStatus, 'simulated_paid')
  assert.equal('workVersion' in paid.data!, false)
  assert.equal((await f.command(1, payment)).status, 409)
  assert.equal((await f.command(3, simulateDelivery(9))).status, 409)
  assert.equal((await f.command(3, simulateReturn(8))).status, 409)
  assert.equal((await f.command(3, simulateReturn(9))).data?.completion?.shipment?.tracking, 'TEST-123')
  assert.equal((await f.command(1, simulateDelivery(10))).status, 403)
  const closed = await f.command(3, simulateDelivery(10))
  assert.equal(closed.data?.status, 'completed')
  assert.ok(closed.data?.completion?.closedAt)
  assert.equal((await f.command(3, simulateDelivery(11))).status, 409)
  const client = await f.read(1)
  assert.equal(client.data?.completion?.report, 'Révision terminée. Étanchéité non testée.')
  assert.equal(client.data?.entries.some(row => row.kind === 'operation'), true)
  assert.equal((await f.photo(1, photoId)).status, 200)
  assert.equal((await f.read(2)).status, 404)
})

test('zero balance requires no second payment; failed check cannot be bypassed by restarting work', async () => {
  const f = fixture()
  await f.command(3, operation)
  await f.command(3, trans('quality_control', 1))
  await f.command(3, qc(2, 'fail'))
  await f.command(3, trans('in_progress', 3))
  await f.command(3, trans('quality_control', 4))
  await f.command(3, qc(5, 'pass', 'Mise à l’heure'))
  assert.equal((await f.command(3, finalize(6))).status, 409)
  await f.command(3, qc(6, 'pass'))
  const result = await f.command(3, finalize(7))
  assert.equal(result.data?.completion?.balanceStatus, 'not_required')
  assert.equal((await f.command(1, { action: 'simulate_balance', expectedVersion: 0, reportId: result.data!.completion!.reportId, confirmSimulation: true })).status, 409)
  assert.equal((await f.command(3, simulateReturn(8))).status, 200)
  assert.equal((await f.command(3, simulateDelivery(9))).data?.status, 'completed')
})
