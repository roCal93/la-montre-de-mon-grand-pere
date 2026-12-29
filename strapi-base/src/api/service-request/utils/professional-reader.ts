const TEST_PRO = 'atelier-pro@example.invalid'
const TEST_CUSTOMERS = ['atelier-a@example.invalid', 'atelier-b@example.invalid']
const PAGE_SIZE = 25
const REQUEST_FIELDS = ['type', 'description', 'watch_description', 'status', 'admin_response', 'createdAt', 'updatedAt']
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
    ...pick(row, ['documentId', ...REQUEST_FIELDS]),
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
type Dependencies = {
  documents: () => Documents
  findUser: (id: number) => Promise<any>
  statuses: readonly string[]
}

/** Temporary staging gate; separate from the legacy admin and API-token paths. */
export function createProfessionalReader({ documents, findUser, statuses }: Dependencies) {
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

  return {
    async proList(ctx: any) {
      if (!await authorize(ctx)) return
      const status = ctx.query?.status
      if (status !== undefined && (typeof status !== 'string' || !statuses.includes(status))) {
        return ctx.badRequest('Statut invalide')
      }
      const rawPage = ctx.query?.page ?? '1'
      if (typeof rawPage !== 'string' || !/^[1-9][0-9]{0,3}$/.test(rawPage)) {
        return ctx.badRequest('Page invalide')
      }
      const page = Number(rawPage)
      // Only test identities; never return migrated real customer data in preview.
      const filters = {
        customer: { email: { $in: TEST_CUSTOMERS } },
        ...(status ? { status: { $eq: status } } : {}),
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
      const row = await documents().findFirst({
        filters: { documentId: { $eq: id }, customer: { email: { $in: TEST_CUSTOMERS } } },
        fields: REQUEST_FIELDS, populate: POPULATE,
      })
      if (!row || !testCustomer(row.customer?.email)) return ctx.notFound('Demande introuvable')
      return { data: project(row) }
    },
  }
}
