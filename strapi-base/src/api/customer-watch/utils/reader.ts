const WATCH_UID = 'api::customer-watch.customer-watch'
const REQUEST_UID = 'api::service-request.service-request'
const WATCH_FIELDS = ['reference', 'source', 'marque', 'modele', 'referencePiece', 'mouvement', 'calibre', 'createdAt']
const REQUEST_FIELDS = ['type', 'description', 'status', 'admin_response', 'review_status', 'review_response', 'createdAt', 'updatedAt', 'atelier_photo_count']

function pick(entry: Record<string, unknown>, fields: string[]) {
  return Object.fromEntries(fields.filter(key => entry[key] !== undefined).map(key => [key, entry[key]]))
}

function owner(ctx: any): number | null {
  const id = ctx.state.user?.id
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

type Documents = { findMany: (query: any) => Promise<any[]>; findFirst: (query: any) => Promise<any> }

export function createReader(documents: (uid: string) => Documents) {
  return {
    async mine(ctx: any) {
      ctx.set('Cache-Control', 'private, no-store')
      if (process.env.ATELIER_REQUESTS_ENABLED !== 'true') return ctx.notFound()
      const id = owner(ctx)
      if (!id) return ctx.unauthorized('Authentification requise')

      // Ignore all caller-provided filters, fields and population.
      const watches = await documents(WATCH_UID).findMany({
        filters: { customer: { id: { $eq: id } } },
        fields: WATCH_FIELDS,
        sort: 'createdAt:desc',
      })
      return { data: watches.map((watch: Record<string, unknown>) => pick(watch, ['documentId', ...WATCH_FIELDS])) }
    },

    async mineOne(ctx: any) {
      ctx.set('Cache-Control', 'private, no-store')
      if (process.env.ATELIER_REQUESTS_ENABLED !== 'true') return ctx.notFound()
      const id = owner(ctx)
      if (!id) return ctx.unauthorized('Authentification requise')
      const documentId = ctx.params?.id
      if (typeof documentId !== 'string' || !/^[a-zA-Z0-9]{24}$/.test(documentId)) return ctx.notFound('Fiche montre introuvable')

      const watch = await documents(WATCH_UID).findFirst({
        filters: { documentId: { $eq: documentId }, customer: { id: { $eq: id } } },
        fields: WATCH_FIELDS,
      })
      if (!watch) return ctx.notFound('Fiche montre introuvable')

      // Scope the history independently, even if data were accidentally linked to the wrong user.
      const requests = await documents(REQUEST_UID).findMany({
        filters: { customer: { id: { $eq: id } }, customer_watch: { documentId: { $eq: documentId } } },
        fields: REQUEST_FIELDS,
        sort: 'createdAt:desc',
      })

      return {
        data: {
          ...pick(watch, ['documentId', ...WATCH_FIELDS]),
          requests: requests.map((request: Record<string, unknown>) => pick(request, ['documentId', ...REQUEST_FIELDS])),
        },
      }
    },
  }
}
