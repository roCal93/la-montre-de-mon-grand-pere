import { randomUUID } from 'node:crypto'

const TEST_PRO = 'atelier-pro@example.invalid'
const TEST_CUSTOMERS = ['atelier-a@example.invalid', 'atelier-b@example.invalid']
const PAGE_SIZE = 25
const BASE_REQUEST_FIELDS = ['type', 'description', 'watch_description', 'status', 'admin_response', 'createdAt', 'updatedAt', 'atelier_photo_count']
const REQUEST_FIELDS = [...BASE_REQUEST_FIELDS, 'review_status', 'review_version', 'review_response']
const REVIEW_STATUSES = ['submitted', 'needs_info', 'accepted', 'refused', 'cancelled'] as const
type ReviewStatus = (typeof REVIEW_STATUSES)[number]
const ACTIONS = { request_info: 'needs_info', accept: 'accepted', refuse: 'refused' } as const
type Action = keyof typeof ACTIONS

function reviewFor(row: any) {
  const watch = row.customer_watch
  if (!row.customer?.id || watch?.customer?.id !== row.customer.id || !watch.documentId) return null
  const status = row.review_status ?? (row.status === 'pending' ? 'submitted' : null)
  if (!REVIEW_STATUSES.includes(status)) return null
  const version = row.review_version ?? 0
  if (!Number.isSafeInteger(version) || version < 0) return null
  return { status: status as ReviewStatus, version, response: row.review_response ?? null,
    canReview: status === 'submitted' || status === 'needs_info' }
}

function parseDecision(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const body = input as Record<string, unknown>
  if (Object.keys(body).some(key => !['action', 'message', 'expectedVersion'].includes(key))) return null
  if (typeof body.action !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, body.action)) return null
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (message.length < 3 || message.length > 4000 ||
      typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) ||
      body.expectedVersion < 0 || body.expectedVersion >= 1000000) return null
  return { action: body.action as Action, message, expectedVersion: body.expectedVersion }
}

function allowedAction(status: ReviewStatus, action: Action) {
  return status === 'submitted' || (status === 'needs_info' && action !== 'request_info')
}

const WATCH_FIELDS = ['reference', 'source', 'marque', 'modele', 'referencePiece', 'mouvement', 'calibre']
const POPULATE = {
  customer: { fields: ['id', 'email', 'username'] },
  customer_watch: { fields: WATCH_FIELDS, populate: { customer: { fields: ['id'] } } },
  watch_file: {
    fields: ['reference'],
    populate: { customer: { fields: ['id'] }, sharedCustomers: { fields: ['id'] }, product: { fields: ['name'] } },
  },
}
const testCustomer = (email: unknown) => typeof email === 'string' && TEST_CUSTOMERS.includes(email)
const pick = (entry: any, fields: string[]) => entry
  ? Object.fromEntries(fields.filter(k => entry[k] !== undefined).map(k => [k, entry[k]]))
  : null

function project(row: any) {
  const customer = row.customer
  const watch = row.customer_watch
  const legacy = row.watch_file
  const ownsLegacy = customer?.id && (legacy?.customer?.id === customer.id ||
    legacy?.sharedCustomers?.some((person: any) => person.id === customer.id))
  return {
    ...pick(row, ['documentId', ...BASE_REQUEST_FIELDS]),
    review: reviewFor(row),
    customer: pick(customer, ['email', 'username']),
    customer_watch: customer?.id && watch?.customer?.id === customer.id
      ? pick(watch, ['documentId', ...WATCH_FIELDS]) : null,
    watch_file: ownsLegacy ? { ...pick(legacy, ['documentId', 'reference']), product: pick(legacy.product, ['name']) } : null,
  }
}

type Documents = {
  findMany: (query: any) => Promise<any[]>
  findFirst: (query: any) => Promise<any>
}
type Workflow = {
  transaction: <T>(work: () => Promise<T>) => Promise<T>
  createEvent: (data: any) => Promise<any>
  createIntervention: (data: any) => Promise<any>
  updateRequest: (documentId: string, data: any) => Promise<any>
  findEvents: (query: any) => Promise<any[]>
  findIntervention: (query: any) => Promise<any>
}
type Dependencies = {
  documents: () => Documents
  findUser: (id: number) => Promise<any>
  statuses: readonly string[]
  workflow?: Workflow
}

/** Temporary staging gate; separate from the legacy admin and API-token paths. */
export function createProfessionalReader({ documents, findUser, statuses, workflow }: Dependencies) {
  async function authorize(ctx: any) {
    ctx.set('Cache-Control', 'private, no-store')
    if (process.env.ATELIER_REQUESTS_ENABLED !== 'true' ||
        process.env.RAILWAY_ENVIRONMENT_NAME !== 'staging') {
      ctx.notFound()
      return false
    }
    const id = ctx.state.user?.id
    if (ctx.state.auth?.strategy?.name !== 'users-permissions' || !Number.isSafeInteger(id) || id <= 0) {
      ctx.unauthorized('Authentification requise')
      return false
    }
    // Read current account and role from the database, not a browser or stale role claim.
    const user = await findUser(id)
    if (!user || user.id !== id || user.email !== TEST_PRO || user.confirmed !== true ||
        user.blocked !== false || user.role?.name?.trim().toLowerCase() !== 'atelier') {
      ctx.forbidden('Accès réservé au rôle Atelier')
      return false
    }
    return true
  }

  const findTestRequest = (id: string) => documents().findFirst({
    filters: { documentId: { $eq: id }, customer: { email: { $in: TEST_CUSTOMERS } } },
    fields: REQUEST_FIELDS, populate: POPULATE,
  })
  function conflict(ctx: any) {
    ctx.status = 409
    return { error: { message: 'Cette demande a changé ou cette décision n’est plus possible. Actualisez la page.' } }
  }

  return {
    async proList(ctx: any) {
      if (!await authorize(ctx)) return
      const status = ctx.query?.status
      if (status !== undefined && (typeof status !== 'string' || !statuses.includes(status))) {
        return ctx.badRequest('Statut invalide')
      }
      const review = ctx.query?.review
      if (review !== undefined && (typeof review !== 'string' || !REVIEW_STATUSES.includes(review as ReviewStatus))) {
        return ctx.badRequest('État de pré-évaluation invalide')
      }
      if (review !== undefined && status !== undefined) return ctx.badRequest('Choisir un seul filtre')
      const rawPage = ctx.query?.page ?? '1'
      if (typeof rawPage !== 'string' || !/^[1-9][0-9]{0,3}$/.test(rawPage)) {
        return ctx.badRequest('Page invalide')
      }
      const page = Number(rawPage)
      // Only test identities; never return migrated real customer data in preview.
      const filters = {
        customer: { email: { $in: TEST_CUSTOMERS } },
        ...(status ? { status: { $eq: status } } : {}),
        ...(review === 'submitted' ? { $or: [{ review_status: { $eq: 'submitted' } }, { review_status: { $null: true }, status: { $eq: 'pending' } }] }
          : review ? { review_status: { $eq: review } } : {}),
      }
      const rows = await documents().findMany({
        filters, fields: REQUEST_FIELDS, populate: POPULATE,
        sort: ['createdAt:desc', 'id:desc'], start: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE + 1,
      })
      const visible = rows.filter(row => testCustomer(row.customer?.email))
      return {
        data: visible.slice(0, PAGE_SIZE).map(project),
        meta: { page, hasMore: rows.length > PAGE_SIZE },
      }
    },

    async proDetail(ctx: any) {
      if (!await authorize(ctx)) return
      const id = ctx.params?.id
      if (typeof id !== 'string' || !/^[a-zA-Z0-9]{24}$/.test(id)) return ctx.notFound('Demande introuvable')
      const row = await findTestRequest(id)
      if (!row || !testCustomer(row.customer?.email)) return ctx.notFound('Demande introuvable')
      const data = project(row)
      if (!workflow || !data.review) return { data }
      const history = data.review.version > 0 ? await workflow.findEvents({
        filters: { request: { documentId: { $eq: id } } },
        fields: ['version', 'from_status', 'to_status', 'message', 'createdAt'],
        sort: 'version:asc', limit: 100,
      }) : []
      const intervention = data.review.status === 'accepted' ? await workflow.findIntervention({
        filters: { request_key: { $eq: id }, request: { documentId: { $eq: id } },
          customer: { id: { $eq: row.customer.id } }, customer_watch: { documentId: { $eq: row.customer_watch.documentId } } },
        fields: ['reference', 'status'],
      }) : null
      return { data: { ...data, history: history.map(event => pick(event, ['version', 'from_status', 'to_status', 'message', 'createdAt'])),
        intervention: pick(intervention, ['documentId', 'reference', 'status']) } }
    },

    async proReview(ctx: any) {
      if (!await authorize(ctx)) return
      if (!workflow) return ctx.notFound()
      const id = ctx.params?.id
      if (typeof id !== 'string' || !/^[a-zA-Z0-9]{24}$/.test(id)) return ctx.notFound('Demande introuvable')
      const input = parseDecision(ctx.request?.body)
      if (!input) return ctx.badRequest('Décision invalide : action, réponse et version requises')
      try {
        const result = await workflow.transaction(async () => {
          const row = await findTestRequest(id)
          if (!row || !testCustomer(row.customer?.email)) return { missing: true } as const
          const review = reviewFor(row)
          if (!review || review.version !== input.expectedVersion || !allowedAction(review.status, input.action)) {
            return { conflict: true } as const
          }
          const next = ACTIONS[input.action]
          const version = review.version + 1
          // Commit the unique transition key first. A competing decision for the same version
          // cannot commit; all writes belong to this same database transaction.
          await workflow.createEvent({
            transition_key: `${id}:${version}`,
            request: { connect: [{ documentId: id }] },
            actor: ctx.state.user.id,
            version, from_status: review.status, to_status: next, message: input.message,
          })
          let intervention = null
          if (next === 'accepted') {
            intervention = await workflow.createIntervention({
              reference: `MGP-I-${randomUUID()}`, request_key: id,
              request: { connect: [{ documentId: id }] }, customer: row.customer.id,
              customer_watch: { connect: [{ documentId: row.customer_watch.documentId }] },
              status: 'opened',
            })
          }
          await workflow.updateRequest(id, {
            review_status: next, review_version: version, review_response: input.message,
          })
          return { status: next, version, intervention: pick(intervention, ['documentId', 'reference', 'status']) }
        })
        if ('missing' in result) return ctx.notFound('Demande introuvable')
        if ('conflict' in result) return conflict(ctx)
        return { data: result }
      } catch (error) {
        // A simultaneous command may have committed a newer version. Do not replay a write.
        const row = await findTestRequest(id)
        const review = row && testCustomer(row.customer?.email) ? reviewFor(row) : null
        if (review && review.version !== input.expectedVersion) return conflict(ctx)
        throw error
      }
    },
  }
}
