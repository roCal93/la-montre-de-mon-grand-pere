import { calculateQuote, createAtelierScope } from './quote-workflow'

const MAX_WORK_ENTRIES = 200
const MAX_ENTRIES = MAX_WORK_ENTRIES + 4
const completionKinds = ['report', 'balance', 'shipment', 'delivery'] as const
const readableStages = ['in_progress', 'awaiting_part', 'quality_control', 'report_ready', 'completed'] as const
const MAX_WORK_PHOTOS = 16
const MAX_PHOTO_BYTES = 320 * 1024
const MAX_STORED_PHOTO_BYTES = 384 * 1024
const kinds = ['operation', 'part', 'note', 'control'] as const
const stages = ['in_progress', 'awaiting_part', 'quality_control'] as const
type Kind = (typeof kinds)[number]
type Stage = (typeof stages)[number]
type Outcome = 'pass' | 'fail' | 'not_performed'
const positions = ['CH', 'CB', '3H', '6H', '9H', '12H'] as const
const phases = ['before', 'during', 'after'] as const
type Position = (typeof positions)[number]
type Phase = (typeof phases)[number]
type MeasurementRow = { position: Position; rate: number | null; amplitude: number | null; beatError: number | null }
type Measurement = { phase: Phase; measuredOn: string | null; frequency: number | null; liftAngle: number | null; conditions: string; rows: MeasurementRow[] }
const measurementLabels: Record<Phase, string> = { before: 'Relevé avant intervention', during: 'Relevé intermédiaire', after: 'Relevé après intervention' }
type WorkCommand = { expectedVersion: number } & (
  | { action: 'record'; kind: Kind; label: string; detail: string; shared: boolean; outcome?: Outcome }
  | { action: 'transition'; next: Stage }
  | { action: 'record_measurement'; measurements: Measurement; shared: boolean }
  | { action: 'finalize'; report: string; confirmSimulation: true }
  | { action: 'simulate_balance'; reportId: string; confirmSimulation: true }
  | { action: 'simulate_return'; carrier: string; tracking: string; confirmSimulation: true }
  | { action: 'simulate_delivery'; confirmSimulation: true }
  | { action: 'record_photo'; phase: Phase; label: string; detail: string; shared: boolean; photo: string }
)
type ScopeDeps = Parameters<typeof createAtelierScope>[0]
type Dependencies = ScopeDeps & {
  findEntries: (query: any) => Promise<any[]>
  findPhoto: (query: any) => Promise<any>
  sanitizePhoto: (photo: string) => Promise<string | null>
  createEntry: (data: any) => Promise<unknown>
  updateIntervention: (id: string, data: any) => Promise<unknown>
  transaction: <T>(work: () => Promise<T>) => Promise<T>
  clock?: () => Date
}
const labels: Record<Stage, string> = {
  in_progress: 'Travaux en cours', awaiting_part: 'En attente de pièces', quality_control: 'Contrôle qualité',
}
const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9]{24}$/.test(v)
const validInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max
const text = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max
const allowedOutcome = (v: unknown): v is Outcome => v === 'pass' || v === 'fail' || v === 'not_performed'
const isStage = (v: unknown): v is Stage => stages.includes(v as Stage)
const link = (documentId: string) => ({ connect: [{ documentId }] })
const filter = (documentId: string) => ({ documentId: { $eq: documentId } })
const relPop = { fields: ['id'] }

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(key => keys.includes(key))
const numberOrNull = (v: unknown, min: number, max: number): v is number | null =>
  v === null || (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max)
const dateOrNull = (v: unknown): v is string | null => {
  if (v === null) return true
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const date = new Date(v + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v
}

/** A missing observation is null, never zero. Preserve only validated measurement fields. */
export function parseMeasurements(raw: unknown): Measurement | null {
  if (!object(raw) || !only(raw, ['phase', 'measuredOn', 'frequency', 'liftAngle', 'conditions', 'rows']) ||
      !phases.includes(raw.phase as Phase) || !dateOrNull(raw.measuredOn) ||
      !(raw.frequency === null || validInt(raw.frequency, 1, 10000000)) ||
      !numberOrNull(raw.liftAngle, 1, 180) || !text(raw.conditions, 0, 2000) ||
      !Array.isArray(raw.rows) || raw.rows.length < 1 || raw.rows.length > 6) return null
  const rows: MeasurementRow[] = []
  for (const row of raw.rows) {
    if (!object(row) || !only(row, ['position', 'rate', 'amplitude', 'beatError']) ||
        !positions.includes(row.position as Position) || rows.some(item => item.position === row.position) ||
        !numberOrNull(row.rate, -99999, 99999) || !numberOrNull(row.amplitude, 0, 500) ||
        !numberOrNull(row.beatError, 0, 100) || (row.rate === null && row.amplitude === null && row.beatError === null)) return null
    rows.push({ position: row.position as Position, rate: row.rate, amplitude: row.amplitude, beatError: row.beatError })
  }
  rows.sort((a, b) => positions.indexOf(a.position) - positions.indexOf(b.position))
  return { phase: raw.phase as Phase, measuredOn: raw.measuredOn, frequency: raw.frequency as number | null, liftAngle: raw.liftAngle,
    conditions: raw.conditions.trim(), rows }
}

export function validPhotoInput(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 16 || value.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 ||
      value.length % 4 !== 0 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value)) return false
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return value.length / 4 * 3 - padding <= MAX_PHOTO_BYTES
}

export function parseWorkCommand(raw: unknown): WorkCommand | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const p = raw as Record<string, unknown>
  if (!validInt(p.expectedVersion, 0, MAX_ENTRIES)) return null
  if (p.action === 'finalize' && only(p, ['action', 'expectedVersion', 'report', 'confirmSimulation']) &&
      p.confirmSimulation === true && text(p.report, 3, 4000)) {
    return { action: 'finalize', expectedVersion: p.expectedVersion, report: p.report.trim(), confirmSimulation: true }
  }
  if (p.action === 'simulate_balance' && only(p, ['action', 'expectedVersion', 'reportId', 'confirmSimulation']) &&
      p.expectedVersion === 0 && p.confirmSimulation === true && isId(p.reportId)) {
    return { action: 'simulate_balance', expectedVersion: 0, reportId: p.reportId, confirmSimulation: true }
  }
  if (p.action === 'simulate_return' && only(p, ['action', 'expectedVersion', 'carrier', 'tracking', 'confirmSimulation']) &&
      p.confirmSimulation === true && text(p.carrier, 1, 100) && text(p.tracking, 1, 150)) {
    return { action: 'simulate_return', expectedVersion: p.expectedVersion, carrier: p.carrier.trim(), tracking: p.tracking.trim(), confirmSimulation: true }
  }
  if (p.action === 'simulate_delivery' && only(p, ['action', 'expectedVersion', 'confirmSimulation']) && p.confirmSimulation === true) {
    return { action: 'simulate_delivery', expectedVersion: p.expectedVersion, confirmSimulation: true }
  }
  if (p.action === 'transition' && isStage(p.next) &&
      Object.keys(p).every(k => ['action', 'expectedVersion', 'next'].includes(k))) {
    return { action: 'transition', expectedVersion: p.expectedVersion, next: p.next }
  }
  if (p.action === 'record_photo' && only(p, ['action', 'expectedVersion', 'phase', 'label', 'detail', 'shared', 'photo']) &&
      phases.includes(p.phase as Phase) && text(p.label, 1, 150) && text(p.detail, 0, 2000) &&
      typeof p.shared === 'boolean' && validPhotoInput(p.photo)) {
    return { action: 'record_photo', expectedVersion: p.expectedVersion, phase: p.phase as Phase,
      label: p.label.trim(), detail: p.detail.trim(), shared: p.shared, photo: p.photo }
  }
  if (p.action === 'record_measurement' && only(p, ['action', 'expectedVersion', 'measurements', 'shared']) && typeof p.shared === 'boolean') {
    const measurements = parseMeasurements(p.measurements)
    return measurements ? { action: 'record_measurement', expectedVersion: p.expectedVersion, measurements, shared: p.shared } : null
  }
  if (p.action !== 'record' || !kinds.includes(p.kind as Kind) ||
      !Object.keys(p).every(k => ['action', 'expectedVersion', 'kind', 'label', 'detail', 'shared', 'outcome'].includes(k)) ||
      !text(p.label, 1, 150) || !text(p.detail, 1, 4000) || typeof p.shared !== 'boolean') return null
  if (p.kind === 'note' && p.shared) return null
  if (p.kind === 'control' ? !allowedOutcome(p.outcome) : p.outcome !== undefined) return null
  return { action: 'record', expectedVersion: p.expectedVersion, kind: p.kind as Kind, label: p.label.trim(),
    detail: p.detail.trim(), shared: p.shared, ...(p.kind === 'control' ? { outcome: p.outcome as Outcome } : {}) }
}

export function canTransition(from: string, to: Stage, hasOperation: boolean) {
  return (from === 'in_progress' && (to === 'awaiting_part' || (to === 'quality_control' && hasOperation))) ||
    ((from === 'awaiting_part' || from === 'quality_control') && to === 'in_progress')
}

/** Only checks since the latest entry into QC can validate this iteration.
 * A failed check must be followed by a passing check of the same label. */
export function canFinalize(rows: any[]) {
  let start = -1
  rows.forEach((row, index) => { if (row.kind === 'status' && row.next_status === 'quality_control') start = index })
  const latest = new Map<string, Outcome>()
  const failed = new Set<string>()
  for (const [index, row] of rows.entries()) {
    if (row.kind !== 'control') continue
    const key = row.label.trim().toLowerCase().normalize('NFC')
    if (index > start) latest.set(key, row.outcome)
    if (row.outcome === 'fail') failed.add(key)
    if (row.outcome === 'pass') failed.delete(key)
  }
  return start >= 0 && failed.size === 0 && [...latest.values()].includes('pass')
}

function completion(rows: any[], status: string, quote: any) {
  const events = rows.filter(row => completionKinds.includes(row.kind))
  if (isStage(status)) {
    if (events.length) throw new Error('Invalid completion history')
    return null
  }
  const [report, ...rest] = events
  const balance = quote.balance_cents as number
  const balanceEntry = rest.find(row => row.kind === 'balance')
  const shipment = rest.find(row => row.kind === 'shipment')
  const delivery = rest.find(row => row.kind === 'delivery')
  const order = ['report', ...(balanceEntry ? ['balance'] : []), ...(shipment ? ['shipment'] : []), ...(delivery ? ['delivery'] : [])]
  if (!report || report.kind !== 'report' || events.some((row, i) => row.kind !== order[i] || row.shared !== true) ||
      events.length !== order.length || !text(report.detail, 3, 4000) ||
      !object(report.closing_data) || report.closing_data.quoteVersion !== quote.version ||
      report.closing_data.balanceCents !== balance ||
      (balanceEntry && (balance <= 0 || !object(balanceEntry.closing_data) || balanceEntry.closing_data.amountCents !== balance)) ||
      (shipment && (balance > 0 && !balanceEntry || !object(shipment.closing_data) ||
        !text(shipment.closing_data.carrier, 1, 100) || !text(shipment.closing_data.tracking, 1, 150))) ||
      (delivery && !shipment) || (status === 'completed') !== Boolean(delivery)) {
    throw new Error('Invalid completion history')
  }
  return {
    reportId: report.documentId as string, report: report.detail as string, reportAt: report.recorded_at as string,
    quoteVersion: quote.version as number, balanceCents: balance,
    balanceStatus: balance === 0 ? 'not_required' : balanceEntry ? 'simulated_paid' : 'pending',
    paidAt: balanceEntry?.recorded_at ?? null,
    shipment: shipment ? { carrier: shipment.closing_data.carrier as string, tracking: shipment.closing_data.tracking as string,
      sentAt: shipment.recorded_at as string, deliveredAt: delivery?.recorded_at ?? null } : null,
    closedAt: delivery?.recorded_at ?? null,
  }
}

export function createWorkWorkflow(deps: Dependencies) {
  const { authorize, findScope, quotes } = createAtelierScope(deps)
  const clock = deps.clock ?? (() => new Date())
  type Scope = NonNullable<Awaited<ReturnType<typeof findScope>>>

  async function eligible(scope: Scope) {
    if (!readableStages.includes(scope.intervention.status) || !scope.intervention.preview_received_at) return null
    const latest = (await quotes(scope))[0]
    if (!latest || latest.status !== 'accepted' || !latest.decided_at) return null
    const total = calculateQuote(latest.lines, latest.forfait_cents)
    return total && total.totalCents === latest.total_cents && total.balanceCents === latest.balance_cents && latest.currency === 'EUR' ? latest : null
  }

  async function entries(scope: Scope) {
    const rows = await deps.findEntries({
      filters: { request: filter(scope.id), intervention: filter(scope.intervention.documentId),
        customer: { id: { $eq: scope.ownerId } }, customer_watch: filter(scope.watchId) },
      fields: ['sequence', 'kind', 'label', 'detail', 'shared', 'outcome', 'previous_status', 'next_status', 'recorded_at', 'measurements', 'photo_phase', 'closing_data'],
      populate: { request: relPop, intervention: relPop, customer: relPop, customer_watch: relPop },
      sort: 'sequence:asc', limit: MAX_ENTRIES + 1,
    })
    if (rows.length !== (scope.intervention.work_version ?? 0) || rows.length > MAX_ENTRIES ||
        rows.some((row, i) => !isId(row.documentId) || row.sequence !== i + 1 ||
          row.request?.documentId !== scope.id || row.intervention?.documentId !== scope.intervention.documentId ||
          row.customer?.id !== scope.ownerId || row.customer_watch?.documentId !== scope.watchId ||
          (!kinds.includes(row.kind) && row.kind !== 'status' && row.kind !== 'measurement' && row.kind !== 'photo' && !completionKinds.includes(row.kind)) || typeof row.shared !== 'boolean' ||
          (row.kind === 'note' && row.shared) || !text(row.label, 1, 150) ||
          !Number.isFinite(new Date(row.recorded_at).getTime()) ||
          (row.kind === 'control' && !allowedOutcome(row.outcome)) ||
          (row.kind === 'measurement' && !parseMeasurements(row.measurements)) ||
          (row.kind === 'photo' && !phases.includes(row.photo_phase)) ||
          (row.kind === 'status' && (!isStage(row.previous_status) || !isStage(row.next_status))))) {
      throw new Error('Invalid intervention journal')
    }
    return rows
  }

  function project(scope: Scope, rows: any[], quote: any) {
    const professional = scope.participant.kind === 'professional'
    return { simulation: true, status: scope.intervention.status,
      ...(professional ? { workVersion: scope.intervention.work_version ?? 0,
        canFinalize: scope.intervention.status === 'quality_control' && canFinalize(rows) } : {}),
      completion: completion(rows, scope.intervention.status, quote),
      entries: rows.filter(row => !completionKinds.includes(row.kind) && (professional || (row.shared === true && row.kind !== 'note'))).map(row => ({
        id: row.documentId, kind: row.kind, label: row.label,
        detail: row.kind === 'status' ? '' : row.detail ?? '',
        recordedAt: row.recorded_at,
        ...(professional ? { shared: row.shared, sequence: row.sequence } : {}),
        ...(row.kind === 'control' ? { outcome: row.outcome } : {}),
        ...(row.kind === 'measurement' ? { measurements: parseMeasurements(row.measurements) } : {}),
        ...(row.kind === 'photo' ? { photoPhase: row.photo_phase } : {}),
        ...(row.kind === 'status' ? { previousStatus: row.previous_status, nextStatus: row.next_status } : {}),
      })),
    }
  }

  function conflict(ctx: any) {
    ctx.status = 409
    return { error: { message: 'Le dossier a changé ou cette action n’est plus possible. Actualisez.' } }
  }

  return {
    async readWork(ctx: any) {
      const participant = await authorize(ctx)
      if (!participant) return
      const id = ctx.params?.id
      if (!isId(id)) return ctx.notFound()
      const scope = await findScope(id, participant)
      const quote = scope && await eligible(scope)
      if (!scope || !quote) return ctx.notFound()
      return { data: project(scope, await entries(scope), quote) }
    },
    async readWorkPhoto(ctx: any) {
      ctx.set('X-Content-Type-Options', 'nosniff')
      const participant = await authorize(ctx)
      if (!participant) return
      const id = ctx.params?.id
      const entryId = ctx.params?.entryId
      if (!isId(id) || !isId(entryId)) return ctx.notFound()
      const scope = await findScope(id, participant)
      if (!scope || !await eligible(scope)) return ctx.notFound()
      const entry = (await entries(scope)).find(row => row.documentId === entryId && row.kind === 'photo')
      if (!entry || (participant.kind === 'customer' && entry.shared !== true)) return ctx.notFound()
      const photo = await deps.findPhoto({
        filters: { documentId: { $eq: entryId }, request: filter(id), intervention: filter(scope.intervention.documentId),
          customer: { id: { $eq: scope.ownerId } }, customer_watch: filter(scope.watchId), kind: { $eq: 'photo' },
          ...(participant.kind === 'customer' ? { shared: { $eq: true } } : {}) },
        fields: ['photo_content', 'kind', 'shared'],
        populate: { request: relPop, intervention: relPop, customer: relPop, customer_watch: relPop },
      })
      if (photo?.documentId !== entryId || photo.kind !== 'photo' || photo.request?.documentId !== id ||
          photo.intervention?.documentId !== scope.intervention.documentId || photo.customer?.id !== scope.ownerId ||
          photo.customer_watch?.documentId !== scope.watchId || (participant.kind === 'customer' && photo.shared !== true) ||
          typeof photo.photo_content !== 'string' || photo.photo_content.length > Math.ceil(MAX_STORED_PHOTO_BYTES / 3) * 4) return ctx.notFound()
      const body = Buffer.from(photo.photo_content, 'base64')
      if (body.length < 4 || body.length > MAX_STORED_PHOTO_BYTES || body[0] !== 0xff || body[1] !== 0xd8 ||
          body.toString('base64') !== photo.photo_content) return ctx.notFound()
      ctx.set('Content-Type', 'image/jpeg')
      ctx.set('Content-Disposition', 'inline; filename="atelier-photo.jpg"')
      ctx.body = body
      ctx.status = 200
    },
    async commandWork(ctx: any) {
      const participant = await authorize(ctx)
      if (!participant) return
      const id = ctx.params?.id
      if (!isId(id)) return ctx.notFound()
      const input = parseWorkCommand(ctx.request?.body)
      if (!input) return ctx.badRequest('Informations de travail invalides')
      const customerAction = input.action === 'simulate_balance'
      if ((participant.kind === 'customer') !== customerAction) return ctx.forbidden('Action réservée à l’autre participant')
      let attemptedVersion: number | undefined
      try {
        const result = await deps.transaction(async () => {
          const scope = await findScope(id, participant)
          const quote = scope && await eligible(scope)
          if (!scope || !quote) return 'missing' as const
          const i = scope.intervention
          const version = i.work_version ?? 0
          if (!validInt(version, 0, MAX_ENTRIES - 1) || (!customerAction && version !== input.expectedVersion)) return 'conflict' as const
          attemptedVersion = version
          const rows = await entries(scope)
          const status = i.status as string
          const finished = completion(rows, status, quote)
          let entry: Record<string, unknown>
          let next = status
          if (input.action === 'finalize') {
            if (status !== 'quality_control' || !canFinalize(rows)) return 'conflict' as const
            next = 'report_ready'
            entry = { kind: 'report', label: 'Rapport final de test', detail: input.report, shared: true,
              closing_data: { quoteVersion: quote.version, balanceCents: quote.balance_cents } }
          } else if (input.action === 'simulate_balance') {
            if (status !== 'report_ready' || !finished || finished.reportId !== input.reportId ||
                finished.balanceStatus !== 'pending') return 'conflict' as const
            entry = { kind: 'balance', label: 'Solde réglé (simulation)', shared: true,
              closing_data: { amountCents: finished.balanceCents } }
          } else if (input.action === 'simulate_return') {
            if (status !== 'report_ready' || !finished || finished.balanceStatus === 'pending' || finished.shipment) return 'conflict' as const
            entry = { kind: 'shipment', label: 'Retour expédié (simulation)', shared: true,
              closing_data: { carrier: input.carrier, tracking: input.tracking } }
          } else if (input.action === 'simulate_delivery') {
            if (status !== 'report_ready' || !finished?.shipment || finished.closedAt) return 'conflict' as const
            next = 'completed'
            entry = { kind: 'delivery', label: 'Livraison et clôture (simulation)', shared: true }
          } else if (!isStage(status) || version >= MAX_WORK_ENTRIES) {
            return 'conflict' as const
          } else if (input.action === 'record') {
            if ((input.kind === 'operation' || input.kind === 'part') && status !== 'in_progress') return 'conflict' as const
            if (input.kind === 'control' && status !== 'quality_control') return 'conflict' as const
            entry = { kind: input.kind, label: input.label, detail: input.detail, shared: input.shared,
              ...(input.kind === 'control' ? { outcome: input.outcome } : {}) }
          } else if (input.action === 'record_photo') {
            if (status === 'awaiting_part' || (input.phase === 'after' && status !== 'quality_control') ||
                rows.filter(row => row.kind === 'photo').length >= MAX_WORK_PHOTOS) return 'conflict' as const
            const clean = await deps.sanitizePhoto(input.photo)
            if (!clean || clean.length > Math.ceil(MAX_STORED_PHOTO_BYTES / 3) * 4) return 'invalid_photo' as const
            entry = { kind: 'photo', label: input.label, detail: input.detail, shared: input.shared,
              photo_phase: input.phase, photo_content: clean }
          } else if (input.action === 'record_measurement') {
            if (status === 'awaiting_part' || (input.measurements.phase === 'after' && status !== 'quality_control')) return 'conflict' as const
            entry = { kind: 'measurement', label: measurementLabels[input.measurements.phase], shared: input.shared, measurements: input.measurements }
          } else {
            if (!canTransition(status, input.next, rows.some(row => row.kind === 'operation' || row.kind === 'part'))) return 'conflict' as const
            next = input.next
            entry = { kind: 'status', label: labels[next], shared: true, previous_status: status, next_status: next }
          }
          // Unique per-intervention sequence is claimed before any state mutation.
          await deps.createEntry({ ...entry, entry_key: i.documentId + ':' + (version + 1), sequence: version + 1,
            request: link(id), intervention: link(i.documentId), customer: scope.ownerId, customer_watch: link(scope.watchId),
            actor: participant.id, recorded_at: clock().toISOString() })
          await deps.updateIntervention(i.documentId, { status: next, work_version: version + 1 })
          return 'ok' as const
        })
        if (result === 'missing') return ctx.notFound()
        if (result === 'conflict') return conflict(ctx)
        if (result === 'invalid_photo') return ctx.badRequest('Photo invalide ou trop volumineuse')
        const scope = await findScope(id, participant)
        const quote = scope && await eligible(scope)
        if (!scope || !quote) return ctx.notFound()
        return { data: project(scope, await entries(scope), quote) }
      } catch (error) {
        const scope = await findScope(id, participant)
        if (scope && attemptedVersion !== undefined && (scope.intervention.work_version ?? 0) !== attemptedVersion) return conflict(ctx)
        throw error
      }
    },
  }
}
