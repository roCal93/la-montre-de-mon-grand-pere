import { randomUUID } from 'node:crypto'

const TEST_CUSTOMERS = ['atelier-a@example.invalid', 'atelier-b@example.invalid']
const TEST_PRO = 'atelier-pro@example.invalid'
const MAX_CENTS = 10000000
const MAX_VERSIONS = 20
const DAY_MS = 86400000
const QUOTE_CATEGORIES = ['diagnostic', 'transport', 'labour', 'parts', 'other'] as const
const QUOTE_STATUSES = ['sent', 'accepted', 'refused', 'replaced', 'expired']
type Category = (typeof QUOTE_CATEGORIES)[number]
type Line = { category: Category; label: string; quantity: number; unitCents: number }
type Action = 'simulate_reception' | 'diagnose' | 'publish' | 'accept' | 'refuse'
type Command = { expectedVersion: number } & (
  | { action: 'simulate_reception'; forfaitCents: number; confirmSimulation: true }
  | { action: 'diagnose'; diagnosis: string }
  | { action: 'publish'; lines: Line[]; validityDays: number; replacesVersion: number }
  | { action: 'accept'; quoteVersion: number; confirmed: true }
  | { action: 'refuse'; quoteVersion: number; reason: string }
)
type Participant = { id: number; kind: 'customer' | 'professional' }
type Notice = { requestId: string; ownerId: number; ownerEmail: string; participant: Participant; workflowVersion: number; text: string }
type Dependencies = {
  findUser: (id: number) => Promise<any>
  findRequest: (query: any) => Promise<any>
  findIntervention: (query: any) => Promise<any>
  findQuotes: (query: any) => Promise<any[]>
  transaction: <T>(work: () => Promise<T>) => Promise<T>
  createEvent: (data: any) => Promise<unknown>
  createQuote: (data: any) => Promise<any>
  updateQuote: (id: string, data: any) => Promise<unknown>
  updateIntervention: (id: string, data: any) => Promise<unknown>
  notify: (notice: Notice) => Promise<unknown>
  clock?: () => Date
}

const isDocId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9]{24}$/.test(value)
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
const text = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.trim().length <= max
const only = (input: Record<string, unknown>, keys: string[]) => Object.keys(input).every(key => keys.includes(key))

export function calculateQuote(input: unknown, forfaitCents: unknown) {
  if (!integer(forfaitCents, 0, MAX_CENTS) || !Array.isArray(input) || input.length < 2 || input.length > 20) return null
  const lines: Line[] = []
  let totalCents = 0
  for (const raw of input) {
    if (!record(raw) || !only(raw, ['category', 'label', 'quantity', 'unitCents']) ||
        !QUOTE_CATEGORIES.includes(raw.category as Category) || !text(raw.label, 1, 150) ||
        !integer(raw.quantity, 1, 100) || !integer(raw.unitCents, 0, MAX_CENTS)) return null
    totalCents += raw.quantity * raw.unitCents
    if (!integer(totalCents, 0, MAX_CENTS)) return null
    lines.push({ category: raw.category as Category, label: raw.label.trim(), quantity: raw.quantity, unitCents: raw.unitCents })
  }
  // Both services must be explicitly present, even when included elsewhere (zero).
  if (lines.filter(line => line.category === 'transport').length !== 1 ||
      lines.filter(line => line.category === 'diagnostic').length !== 1 ||
      totalCents < forfaitCents) return null
  return { lines, totalCents, forfaitCents, balanceCents: totalCents - forfaitCents }
}

export function parseQuoteCommand(raw: unknown): Command | null {
  if (!record(raw) || !integer(raw.expectedVersion, 0, 999999)) return null
  const common = ['action', 'expectedVersion']
  const expectedVersion = raw.expectedVersion
  if (raw.action === 'simulate_reception' && only(raw, [...common, 'forfaitCents', 'confirmSimulation']) &&
      raw.confirmSimulation === true && integer(raw.forfaitCents, 0, MAX_CENTS)) {
    return { action: raw.action, expectedVersion, forfaitCents: raw.forfaitCents, confirmSimulation: true }
  }
  if (raw.action === 'diagnose' && only(raw, [...common, 'diagnosis']) && text(raw.diagnosis, 3, 4000)) {
    return { action: raw.action, expectedVersion, diagnosis: raw.diagnosis.trim() }
  }
  if (raw.action === 'publish' && only(raw, [...common, 'lines', 'validityDays', 'replacesVersion']) &&
      integer(raw.validityDays, 1, 90) && integer(raw.replacesVersion, 0, MAX_VERSIONS)) {
    const quote = calculateQuote(raw.lines, 0)
    if (quote) return { action: raw.action, expectedVersion, lines: quote.lines, validityDays: raw.validityDays, replacesVersion: raw.replacesVersion }
  }
  if (raw.action === 'accept' && only(raw, [...common, 'quoteVersion', 'confirmed']) &&
      raw.confirmed === true && integer(raw.quoteVersion, 1, MAX_VERSIONS)) {
    return { action: raw.action, expectedVersion, quoteVersion: raw.quoteVersion, confirmed: true }
  }
  if (raw.action === 'refuse' && only(raw, [...common, 'quoteVersion', 'reason']) &&
      integer(raw.quoteVersion, 1, MAX_VERSIONS) && text(raw.reason, 0, 2000)) {
    return { action: raw.action, expectedVersion, quoteVersion: raw.quoteVersion, reason: raw.reason.trim() }
  }
  return null
}

export function effectiveQuoteStatus(row: { status: string; valid_until: string | Date }, now: Date) {
  const expiry = new Date(row.valid_until).getTime()
  if (row.status === 'sent' && (!Number.isFinite(expiry) || expiry <= now.getTime())) return 'expired'
  return row.status
}

const link = (documentId: string) => ({ connect: [{ documentId }] })
const relFilter = (documentId: string) => ({ documentId: { $eq: documentId } })
const relPop = { fields: ['id'] }
const POPULATE = {
  request: relPop, intervention: relPop, customer: { fields: ['id'] }, customer_watch: relPop,
}
const QUOTE_FIELDS = ['reference', 'version', 'status', 'currency', 'lines', 'diagnosis', 'total_cents', 'forfait_cents', 'balance_cents', 'sent_at', 'valid_until', 'decided_at', 'decision_note']
const INTERVENTION_FIELDS = ['reference', 'status', 'request_key', 'workflow_version', 'preview_forfait_cents', 'preview_received_at', 'quote_diagnosis', 'work_version']
type Scope = { id: string; ownerId: number; ownerEmail: string; watchId: string; intervention: any; participant: Participant }

function sharesScope(row: any, scope: Scope) {
  return row?.request?.documentId === scope.id && row?.intervention?.documentId === scope.intervention.documentId &&
    row?.customer?.id === scope.ownerId && row?.customer_watch?.documentId === scope.watchId
}

function quoteDto(row: any, now: Date) {
  const totals = calculateQuote(row.lines, row.forfait_cents)
  if (!totals || totals.totalCents !== row.total_cents || totals.balanceCents !== row.balance_cents ||
      row.currency !== 'EUR' || !QUOTE_STATUSES.includes(row.status) ||
      !integer(row.version, 1, MAX_VERSIONS) || !text(row.reference, 1, 64) || !text(row.diagnosis, 3, 4000) ||
      !Number.isFinite(new Date(row.valid_until).getTime()) || !Number.isFinite(new Date(row.sent_at).getTime())) throw new Error('Invalid stored quote')
  return {
    reference: row.reference, version: row.version, status: effectiveQuoteStatus(row, now), currency: 'EUR',
    lines: totals.lines, diagnosis: row.diagnosis, totalCents: totals.totalCents,
    forfaitCents: totals.forfaitCents, balanceCents: totals.balanceCents,
    sentAt: row.sent_at, validUntil: row.valid_until, decidedAt: row.decided_at ?? null, decisionNote: row.decision_note ?? null,
  }
}

export function createAtelierScope(deps: Pick<Dependencies, 'findUser' | 'findRequest' | 'findIntervention' | 'findQuotes'>) {
  async function authorize(ctx: any): Promise<Participant | null> {
    ctx.set('Cache-Control', 'private, no-store, max-age=0')
    if (process.env.ATELIER_REQUESTS_ENABLED !== 'true' || process.env.RAILWAY_ENVIRONMENT_NAME !== 'staging') {
      ctx.notFound(); return null
    }
    const id = ctx.state.user?.id
    if (ctx.state.auth?.strategy?.name !== 'users-permissions' || !integer(id, 1, Number.MAX_SAFE_INTEGER)) {
      ctx.unauthorized(); return null
    }
    const user = await deps.findUser(id)
    if (!user || user.id !== id || user.confirmed !== true || user.blocked !== false) { ctx.notFound(); return null }
    const role = user.role?.name?.trim().toLowerCase()
    if (user.email === TEST_PRO && role === 'atelier') return { id, kind: 'professional' }
    if (TEST_CUSTOMERS.includes(user.email) && role === 'authenticated') return { id, kind: 'customer' }
    ctx.notFound(); return null
  }
  async function findScope(id: string, participant: Participant): Promise<Scope | null> {
    const row = await deps.findRequest({
      filters: { documentId: { $eq: id }, customer: { email: { $in: TEST_CUSTOMERS },
        ...(participant.kind === 'customer' ? { id: { $eq: participant.id } } : {}) } },
      fields: ['review_status'],
      populate: { customer: { fields: ['id', 'email'] }, customer_watch: { fields: ['id'], populate: { customer: { fields: ['id'] } } } },
    })
    const owner = row?.customer
    const watch = row?.customer_watch
    if (row?.documentId !== id || row?.review_status !== 'accepted' ||
        !integer(owner?.id, 1, Number.MAX_SAFE_INTEGER) || !TEST_CUSTOMERS.includes(owner.email) ||
        (participant.kind === 'customer' && participant.id !== owner.id) ||
        !isDocId(watch?.documentId) || watch.customer?.id !== owner.id) return null
    const intervention = await deps.findIntervention({
      filters: { request_key: { $eq: id }, request: relFilter(id), customer: { id: { $eq: owner.id } },
        customer_watch: relFilter(watch.documentId) },
      fields: INTERVENTION_FIELDS,
      populate: { request: relPop, customer: { fields: ['id'] }, customer_watch: relPop },
    })
    if (!isDocId(intervention?.documentId) || intervention.request_key !== id ||
        intervention.request?.documentId !== id || intervention.customer?.id !== owner.id ||
        intervention.customer_watch?.documentId !== watch.documentId) return null
    return { id, ownerId: owner.id, ownerEmail: owner.email, watchId: watch.documentId, intervention, participant }
  }
  async function quotes(scope: Scope) {
    const rows = await deps.findQuotes({
      filters: { request: relFilter(scope.id), intervention: relFilter(scope.intervention.documentId),
        customer: { id: { $eq: scope.ownerId } }, customer_watch: relFilter(scope.watchId) },
      fields: QUOTE_FIELDS, populate: POPULATE, sort: 'version:desc', limit: MAX_VERSIONS + 1,
    })
    // Reject inconsistent data instead of exposing any cross-linked document.
    if (rows.length > MAX_VERSIONS || rows.some((row, index) => !sharesScope(row, scope) || !isDocId(row.documentId) || row.version !== rows.length - index || row.reference !== rows[0].reference)) throw new Error('Invalid quote scope')
    return rows
  }
  return { authorize, findScope, quotes }
}

export function createQuoteWorkflow(deps: Dependencies) {
  const clock = deps.clock ?? (() => new Date())
  const { authorize, findScope, quotes } = createAtelierScope(deps)
  function project(scope: Scope, rows: any[], now: Date) {
    const i = scope.intervention
    return {
      simulation: true, reference: i.reference, status: i.status, workflowVersion: i.workflow_version ?? 0,
      receivedAt: i.preview_received_at ?? null, forfaitCents: i.preview_forfait_cents ?? null,
      diagnosis: scope.participant.kind === 'professional' ? i.quote_diagnosis ?? null : null,
      quotes: rows.map(row => quoteDto(row, now)),
    }
  }
  function conflict(ctx: any) {
    ctx.status = 409
    return { error: { message: 'Le dossier a changé ou cette action n’est plus possible. Actualisez.' } }
  }
  return {
    async readQuotes(ctx: any) {
      const participant = await authorize(ctx)
      if (!participant) return
      const id = ctx.params?.id
      if (!isDocId(id)) return ctx.notFound()
      const scope = await findScope(id, participant)
      if (!scope) return ctx.notFound()
      return { data: project(scope, await quotes(scope), clock()) }
    },
    async commandQuote(ctx: any) {
      const participant = await authorize(ctx)
      if (!participant) return
      const id = ctx.params?.id
      if (!isDocId(id)) return ctx.notFound()
      const input = parseQuoteCommand(ctx.request?.body)
      if (!input) return ctx.badRequest('Informations de devis invalides')
      const isCustomerAction = input.action === 'accept' || input.action === 'refuse'
      if ((participant.kind === 'customer') !== isCustomerAction) return ctx.forbidden('Action réservée à l’autre participant')

      try {
        const outcome = await deps.transaction(async () => {
          const scope = await findScope(id, participant)
          if (!scope) return { missing: true } as const
          const i = scope.intervention
          const previousVersion = i.workflow_version ?? 0
          if (!integer(previousVersion, 0, 999999) || previousVersion !== input.expectedVersion) return { conflict: true } as const
          const rows = await quotes(scope)
          const latest = rows[0]
          const now = clock()
          const nextVersion = previousVersion + 1
          const association = { request: link(id), intervention: link(i.documentId), customer: scope.ownerId, customer_watch: link(scope.watchId) }
          let change: Record<string, unknown>
          let quoteVersion: number | undefined
          let newQuote: Record<string, unknown> | null = null
          let previousQuote: { id: string; data: Record<string, unknown> } | null = null
          let notice: string | null = null
          if (input.action === 'simulate_reception') {
            if (i.status !== 'opened' || rows.length || i.preview_received_at) return { conflict: true } as const
            change = { status: 'received', preview_forfait_cents: input.forfaitCents, preview_received_at: now.toISOString() }
          } else if (input.action === 'diagnose') {
            if (!['received', 'diagnosis'].includes(i.status) || rows.length || !i.preview_received_at ||
                !integer(i.preview_forfait_cents, 0, MAX_CENTS)) return { conflict: true } as const
            change = { status: 'diagnosis', quote_diagnosis: input.diagnosis }
          } else if (input.action === 'publish') {
            if (!['diagnosis', 'awaiting_approval'].includes(i.status) || !i.preview_received_at ||
                !text(i.quote_diagnosis, 3, 4000) || input.replacesVersion !== (latest?.version ?? 0) ||
                rows.length >= MAX_VERSIONS || (latest && !['sent', 'expired'].includes(effectiveQuoteStatus(latest, now))) ||
                (i.status === 'awaiting_approval' && !latest)) return { conflict: true } as const
            const totals = calculateQuote(input.lines, i.preview_forfait_cents)
            if (!totals) return { invalid: true } as const
            quoteVersion = (latest?.version ?? 0) + 1
            if (!integer(quoteVersion, 1, MAX_VERSIONS)) return { conflict: true } as const
            const reference = latest?.reference ?? `MGP-D-${randomUUID()}`
            if (latest) previousQuote = { id: latest.documentId, data: { status: effectiveQuoteStatus(latest, now) === 'expired' ? 'expired' : 'replaced' } }
            newQuote = {
              ...association, quote_key: `${i.documentId}:${quoteVersion}`, reference, version: quoteVersion,
              status: 'sent', currency: 'EUR', lines: totals.lines, diagnosis: i.quote_diagnosis,
              total_cents: totals.totalCents, forfait_cents: totals.forfaitCents, balance_cents: totals.balanceCents,
              sent_at: now.toISOString(), valid_until: new Date(now.getTime() + input.validityDays * DAY_MS).toISOString(),
            }
            change = { status: 'awaiting_approval' }
            notice = `[TEST] Le devis ${reference} — version ${quoteVersion} est disponible dans la rubrique Devis de votre demande. Aucun paiement réel.`
          } else {
            if (i.status !== 'awaiting_approval' || !latest || latest.version !== input.quoteVersion ||
                effectiveQuoteStatus(latest, now) !== 'sent') return { conflict: true } as const
            // Do not accept a broken/altered snapshot.
            quoteDto(latest, now)
            quoteVersion = latest.version
            const accepted = input.action === 'accept'
            previousQuote = { id: latest.documentId, data: { status: accepted ? 'accepted' : 'refused',
              decided_at: now.toISOString(), decision_actor: participant.id,
              ...(input.action === 'refuse' && input.reason ? { decision_note: input.reason } : {}) } }
            change = { status: accepted ? 'in_progress' : 'return_pending' }
            notice = `[TEST] Le client a ${accepted ? 'accepté' : 'refusé'} le devis ${latest.reference} — version ${quoteVersion}.`
          }
          // Competing commands must contend on this unique key before any quote/status change.
          await deps.createEvent({ ...association, actor: participant.id, event_key: `${i.documentId}:${nextVersion}`,
            workflow_version: nextVersion, action: input.action, ...(quoteVersion ? { quote_version: quoteVersion } : {}),
            detail: input.action === 'simulate_reception' ? { simulation: true, forfaitCents: input.forfaitCents } :
              input.action === 'diagnose' ? { diagnosis: input.diagnosis } : { simulation: true },
          })
          if (previousQuote) await deps.updateQuote(previousQuote.id, previousQuote.data)
          if (newQuote) await deps.createQuote(newQuote)
          await deps.updateIntervention(i.documentId, { ...change, workflow_version: nextVersion })
          if (notice) await deps.notify({ requestId: id, ownerId: scope.ownerId, ownerEmail: scope.ownerEmail, participant,
            workflowVersion: nextVersion, text: notice })
          return { ok: true } as const
        })
        if ('missing' in outcome) return ctx.notFound()
        if ('conflict' in outcome) return conflict(ctx)
        if ('invalid' in outcome) return ctx.badRequest('Le montant total doit inclure le diagnostic et le transport, et couvrir le forfait initial.')
        // Fetch committed state; on a lost response the expected version prevents a duplicate.
        const scope = await findScope(id, participant)
        if (!scope) return ctx.notFound()
        return { data: project(scope, await quotes(scope), clock()) }
      } catch (error) {
        const scope = await findScope(id, participant)
        if (scope && (scope.intervention.workflow_version ?? 0) !== input.expectedVersion) return conflict(ctx)
        throw error
      }
    },
  }
}
