/** Private Atelier conversation, keyed by the stable service request. */
const TEST_CUSTOMERS = ['atelier-a@example.invalid', 'atelier-b@example.invalid']
const TEST_PRO = 'atelier-pro@example.invalid'
const PAGE_SIZE = 30
const MESSAGE_FIELDS = ['id', 'body', 'author_kind', 'createdAt']
const MESSAGE_POPULATE = { author: { fields: ['id'] }, customer: { fields: ['id'] } }
type Participant = { id: number; kind: 'customer' | 'professional' }
type Dependencies = {
  findUser: (id: number) => Promise<any>
  findRequest: (query: any) => Promise<any>
  findMessages: (query: any) => Promise<any[]>
  findMessage: (query: any) => Promise<any>
  createMessage: (data: any) => Promise<any>
  findEvents: (query: any) => Promise<any[]>
}

function isDocumentId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{24}$/.test(value)
}

function parseMessage(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const body = input as Record<string, unknown>
  if (Object.keys(body).some(key => !['body', 'submissionId'].includes(key))) return null
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text || text.length > 4000 || typeof body.submissionId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.submissionId)) return null
  return { body: text, submissionId: body.submissionId.toLowerCase() }
}

function messageDto(row: any, participant: Participant) {
  return {
    id: row.documentId,
    kind: 'message',
    author: row.author_kind,
    mine: row.author?.id === participant.id,
    body: row.body,
    createdAt: row.createdAt,
  }
}

function decisionDto(row: any, participant: Participant) {
  return {
    id: row.documentId,
    kind: 'decision',
    author: 'professional',
    mine: row.actor?.id === participant.id,
    body: row.message,
    createdAt: row.createdAt,
    decision: row.to_status,
  }
}

export function createThreadController(deps: Dependencies) {
  async function authorize(ctx: any): Promise<Participant | null> {
    ctx.set('Cache-Control', 'private, no-store')
    if (process.env.ATELIER_REQUESTS_ENABLED !== 'true' ||
        process.env.RAILWAY_ENVIRONMENT_NAME !== 'staging') {
      ctx.notFound()
      return null
    }
    const id = ctx.state.user?.id
    if (ctx.state.auth?.strategy?.name !== 'users-permissions' || !Number.isSafeInteger(id) || id <= 0) {
      ctx.unauthorized('Authentification requise')
      return null
    }
    const user = await deps.findUser(id)
    if (!user || user.id !== id || user.blocked !== false || user.confirmed !== true) {
      ctx.forbidden('Compte non autorisé')
      return null
    }
    const role = user.role?.name?.trim().toLowerCase()
    if (user.email === TEST_PRO && role === 'atelier') return { id, kind: 'professional' }
    if (TEST_CUSTOMERS.includes(user.email) && role === 'authenticated') return { id, kind: 'customer' }
    ctx.forbidden('Compte non autorisé')
    return null
  }

  async function openThread(ctx: any) {
    const participant = await authorize(ctx)
    if (!participant) return null
    const id = ctx.params?.id
    if (!isDocumentId(id)) { ctx.notFound('Demande introuvable'); return null }
    const row = await deps.findRequest({
      filters: {
        documentId: { $eq: id },
        customer: { email: { $in: TEST_CUSTOMERS }, ...(participant.kind === 'customer' ? { id: { $eq: participant.id } } : {}) },
      },
      fields: ['status', 'review_status'],
      populate: {
        customer: { fields: ['id', 'email'] },
        customer_watch: { fields: ['reference'], populate: { customer: { fields: ['id'] } } },
      },
    })
    const customer = row?.customer
    const watch = row?.customer_watch
    if (!row || row.documentId !== id || !Number.isSafeInteger(customer?.id) || customer.id <= 0 ||
        !TEST_CUSTOMERS.includes(customer.email) || watch?.customer?.id !== customer.id ||
        (participant.kind === 'customer' && customer.id !== participant.id)) {
      ctx.notFound('Demande introuvable')
      return null
    }
    return { id, customerId: customer.id as number, participant }
  }

  const scope = (thread: { id: string; customerId: number }) => ({
    request: { documentId: { $eq: thread.id } }, customer: { id: { $eq: thread.customerId } },
  })

  return {
    async readThread(ctx: any) {
      const thread = await openThread(ctx)
      if (!thread) return
      const before = ctx.query?.before
      if (before !== undefined && (typeof before !== 'string' || !/^[1-9][0-9]{0,14}$/.test(before) || !Number.isSafeInteger(Number(before)))) {
        return ctx.badRequest('Curseur invalide')
      }
      const rows = await deps.findMessages({
        filters: { ...scope(thread), ...(before ? { id: { $lt: Number(before) } } : {}) },
        fields: MESSAGE_FIELDS,
        populate: MESSAGE_POPULATE,
        sort: 'id:desc', limit: PAGE_SIZE + 1,
      })
      // Decisions are projected from the existing audit history. No migration or duplicate of messages.
      const events = before ? [] : await deps.findEvents({
        filters: { request: { documentId: { $eq: thread.id } } },
        fields: ['message', 'to_status', 'createdAt'], populate: { actor: { fields: ['id'] } },
        sort: 'version:asc', limit: 100,
      })
      const page = rows.slice(0, PAGE_SIZE)
      const last = page[page.length - 1]
      const nextBefore = rows.length > PAGE_SIZE && Number.isSafeInteger(last?.id) && last.id > 0 ? String(last.id) : null
      return { data: {
        messages: page.filter(row => row.customer?.id === thread.customerId && (row.author_kind === 'professional' || (row.author_kind === 'customer' && row.author?.id === thread.customerId)))
          .map(row => messageDto(row, thread.participant)),
        decisions: events.map(row => decisionDto(row, thread.participant)),
        nextBefore,
      } }
    },

    async sendMessage(ctx: any) {
      const thread = await openThread(ctx)
      if (!thread) return
      const input = parseMessage(ctx.request?.body)
      if (!input) return ctx.badRequest('Message invalide : 1 à 4000 caractères')
      const { participant } = thread
      const key = `${thread.id}:${participant.id}:${input.submissionId}`
      const findExisting = () => deps.findMessage({
        filters: { ...scope(thread), submission_key: { $eq: key }, author: { id: { $eq: participant.id } } },
        fields: MESSAGE_FIELDS, populate: MESSAGE_POPULATE,
      })
      function replay(existing: any) {
        if (existing.body !== input.body || existing.author?.id !== participant.id || existing.customer?.id !== thread.customerId) {
          ctx.status = 409
          return { error: { message: 'Identifiant de message déjà utilisé' } }
        }
        ctx.status = 200
        return { data: messageDto(existing, participant), replayed: true }
      }
      const prior = await findExisting()
      if (prior) return replay(prior)
      try {
        const entry = await deps.createMessage({
          request: { connect: [{ documentId: thread.id }] }, customer: thread.customerId,
          author: participant.id, author_kind: participant.kind, body: input.body, submission_key: key,
        })
        ctx.status = 201
        return { data: messageDto(entry, participant), replayed: false }
      } catch (error) {
        // Unique submission key makes a retry or concurrent double click harmless.
        const existing = await findExisting()
        if (existing) return replay(existing)
        throw error
      }
    },
  }
}
