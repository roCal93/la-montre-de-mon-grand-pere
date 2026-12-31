/**
 * Service requests: legacy watch files and private Atelier watches.
 * Content API input, relationships and response fields are explicitly scoped.
 */

import { createHash, randomUUID } from 'node:crypto'
import { factories } from '@strapi/strapi'
import { isRecord, parseSubmission, REQUEST_STATUSES, watchLabel } from '../utils/submission'

import { createProfessionalReader } from '../utils/professional-reader'
import { createThreadController } from '../utils/thread'
import { persistMessageAndNotification, notificationData } from '../../atelier-notification/utils/outbox'
import { createQuoteWorkflow } from '../utils/quote-workflow'
import { createWorkWorkflow } from '../utils/work-workflow'
import { createPhotoReader, isPhotoCustomer, photoPreviewEnabled } from '../utils/photo-reader'
import { sanitizePhotos } from '../utils/photo-storage'

type UID = 'api::service-request.service-request'
const MODEL_UID: UID = 'api::service-request.service-request'
const WATCH_UID = 'api::customer-watch.customer-watch'
const LEGACY_WATCH_UID = 'api::watch-file.watch-file'

type User = { id: number; email?: string }
const WATCH_FIELDS = ['reference', 'source', 'marque', 'modele', 'referencePiece', 'mouvement', 'calibre']
const REVIEW_FIELDS = ['review_status', 'review_response']
const REQUEST_FIELDS = ['type', 'watch_description', 'description', 'status', 'admin_response', 'createdAt', 'updatedAt', 'atelier_photo_count']
const LEGACY_POPULATE = {
  customer: { fields: ['id'] },
  sharedCustomers: { fields: ['id'] },
  product: { fields: ['name'] },
}
const SAFE_POPULATE = {
  customer: { fields: ['id', 'email', 'username'] },
  watch_file: { fields: ['reference'], populate: LEGACY_POPULATE },
  customer_watch: { fields: WATCH_FIELDS, populate: { customer: { fields: ['id'] } } },
  photos: { fields: ['name', 'url', 'alternativeText', 'width', 'height'] },
}

function isAdmin(user?: User | null) {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase()
  return Boolean(email && user?.email?.toLowerCase() === email)
}

function canManage(ctx: any) {
  const user = ctx.state.user as User | null
  if (user) return isAdmin(user)
  // The core router still verifies the token's specific API permission.
  return ctx.state.auth?.strategy?.name === 'api-token' && Boolean(ctx.state.auth?.credentials)
}

function canAccessLegacy(watch: any, customerId: number) {
  return Boolean(watch && (
    watch.customer?.id === customerId ||
    watch.sharedCustomers?.some((person: { id: number }) => person.id === customerId)
  ))
}

function pick(entry: any, fields: string[]) {
  if (!entry) return null
  return Object.fromEntries(fields.filter((key) => entry[key] !== undefined).map((key) => [key, entry[key]]))
}

function toResponse(entry: any, admin = false) {
  const customer = entry.customer
  const watch = entry.customer_watch
  const legacy = entry.watch_file

  return {
    ...pick(entry, ['id', 'documentId', ...REQUEST_FIELDS]),
    ...(watch && customer?.id && watch.customer?.id === customer.id ? pick(entry, REVIEW_FIELDS) : {}),
    customer: pick(customer, ['id', 'documentId', 'email', 'username']),
    watch_file: legacy && (admin || canAccessLegacy(legacy, customer?.id))
      ? { ...pick(legacy, ['id', 'documentId', 'reference']), product: pick(legacy.product, ['id', 'documentId', 'name']) }
      : null,
    customer_watch: watch && customer?.id && watch.customer?.id === customer.id
      ? pick(watch, ['id', 'documentId', ...WATCH_FIELDS])
      : null,
    photos: Array.isArray(entry.photos)
      ? entry.photos.map((photo: unknown) => pick(photo, ['id', 'documentId', 'name', 'url', 'alternativeText', 'width', 'height']))
      : [],
  }
}

function mergeFilters(baseFilters: unknown, ownershipFilter: Record<string, unknown> | null) {
  if (!ownershipFilter) return baseFilters
  if (!baseFilters) return ownershipFilter
  return { $and: [baseFilters, ownershipFilter] }
}

export default factories.createCoreController(MODEL_UID, ({ strapi }) => {
  // Generated Strapi types are refreshed separately after schema changes.
  const requests = () => strapi.documents(MODEL_UID) as any
  const watches = () => strapi.documents(WATCH_UID as any) as any
  const legacyWatches = () => strapi.documents(LEGACY_WATCH_UID) as any

  const findUser = (id: number) => strapi.db.query('plugin::users-permissions.user').findOne({
    where: { id },
    select: ['id', 'email', 'blocked', 'confirmed'],
    populate: { role: { select: ['name'] } },
  })
  const messages = () => strapi.documents('api::atelier-message.atelier-message' as any) as any
  const events = () => strapi.documents('api::atelier-status-event.atelier-status-event' as any) as any
  const privatePhotos = () => strapi.documents('api::atelier-request-photo.atelier-request-photo' as any) as any
  const interventions = () => strapi.documents('api::atelier-intervention.atelier-intervention' as any) as any
  const quotes = () => strapi.documents('api::atelier-quote-version.atelier-quote-version' as any) as any
  const quoteEvents = () => strapi.documents('api::atelier-quote-event.atelier-quote-event' as any) as any

  const workEntries = () => strapi.documents('api::atelier-work-entry.atelier-work-entry' as any) as any

  return {
    ...createWorkWorkflow({
      findUser,
      findRequest: (query) => requests().findFirst(query),
      findIntervention: (query) => interventions().findFirst(query),
      findQuotes: (query) => quotes().findMany(query),
      findEntries: (query) => workEntries().findMany(query),
      findPhoto: (query) => workEntries().findFirst(query),
      sanitizePhoto: async (photo) => (await sanitizePhotos([photo]))?.[0] ?? null,
      createEntry: (data) => workEntries().create({ data }),
      updateIntervention: (documentId, data) => interventions().update({ documentId, data }),
      transaction: async <T>(work: () => Promise<T>): Promise<T> => {
        return await strapi.db.transaction(async () => await work())
      },
    }),
    ...createQuoteWorkflow({
      findUser,
      findRequest: (query) => requests().findFirst(query),
      findIntervention: (query) => interventions().findFirst(query),
      findQuotes: (query) => quotes().findMany(query),
      transaction: async <T>(work: () => Promise<T>): Promise<T> => {
        return await strapi.db.transaction(async () => await work())
      },
      createEvent: (data) => quoteEvents().create({ data }),
      createQuote: (data) => quotes().create({ data }),
      updateQuote: (documentId, data) => quotes().update({ documentId, data }),
      updateIntervention: (documentId, data) => interventions().update({ documentId, data }),
      // Use the existing tested notification outbox. Both the message and
      // notification join the command transaction; no payment or HTTP send here.
      notify: async ({ requestId, ownerId, ownerEmail, participant, workflowVersion, text }) => {
        const message = await messages().create({ data: {
          request: { connect: [{ documentId: requestId }] }, customer: ownerId,
          author: participant.id, author_kind: participant.kind, body: text,
          submission_key: `quote:${requestId}:${workflowVersion}`,
        } })
        const customer = participant.kind === 'professional'
        const target = { requestId, recipientKind: customer ? 'customer' as const : 'professional' as const,
          recipientEmail: customer ? ownerEmail : 'atelier-pro@example.invalid' }
        await (strapi.documents('api::atelier-notification.atelier-notification' as any) as any).create({
          data: notificationData(message.documentId, target, process.env),
        })
      },
    }),
    ...createPhotoReader({
      findUser,
      findRequest: (query) => requests().findFirst(query),
      findPhoto: (query) => privatePhotos().findFirst(query),
    }),
    ...createThreadController({
      findUser,
      findRequest: (query) => requests().findFirst(query),
      findMessages: (query) => messages().findMany(query),
      findMessage: (query) => messages().findFirst(query),
      createMessage: (data, target) => persistMessageAndNotification({
        transaction: async <T>(work: () => Promise<T>): Promise<T> => {
          return await strapi.db.transaction(async () => await work())
        },
        createMessage: () => messages().create({ data, populate: { author: { fields: ['id'] }, customer: { fields: ['id'] } } }),
        createNotification: (event) => (strapi.documents('api::atelier-notification.atelier-notification' as any) as any).create({ data: event }),
      }, target, process.env),
      findEvents: (query) => events().findMany(query),
      // Only rows already authorized by the thread controller. Conditional update preserves the first read.
      markMessageRead: (id, readAt) => strapi.db.query('api::atelier-message.atelier-message' as any).updateMany({
        where: { id, read_at: { $null: true } }, data: { read_at: readAt },
      }),
    }),
    ...createProfessionalReader({
      documents: requests,
      statuses: REQUEST_STATUSES,
      workflow: {
        transaction: async <T>(work: () => Promise<T>): Promise<T> => {
          return await strapi.db.transaction(async () => await work())
        },
        createEvent: (data) => (strapi.documents('api::atelier-status-event.atelier-status-event' as any) as any).create({ data }),
        createIntervention: (data) => (strapi.documents('api::atelier-intervention.atelier-intervention' as any) as any).create({ data }),
        updateRequest: (documentId, data) => requests().update({ documentId, data }),
        findEvents: (query) => (strapi.documents('api::atelier-status-event.atelier-status-event' as any) as any).findMany(query),
        findIntervention: (query) => (strapi.documents('api::atelier-intervention.atelier-intervention' as any) as any).findFirst(query),
      },
      findUser,
    }),
    async find(ctx) {
      const user = ctx.state.user as User | null
      if (!user) return ctx.unauthorized('Authentification requise')

      const admin = isAdmin(user)
      const ownershipFilter = admin && ctx.query.adminAll === 'true'
        ? null
        : { customer: { id: { $eq: user.id } } }

      await this.validateQuery(ctx)
      const sanitizedQuery = await this.sanitizeQuery(ctx)
      const entries = await requests().findMany({
        ...sanitizedQuery,
        filters: mergeFilters(sanitizedQuery.filters, ownershipFilter),
        fields: [...REQUEST_FIELDS, ...REVIEW_FIELDS],
        populate: SAFE_POPULATE,
      })

      return { data: entries.map((entry: any) => toResponse(entry, admin)), meta: {} }
    },

    async findOne(ctx) {
      const user = ctx.state.user as User | null
      if (!user) return ctx.unauthorized('Authentification requise')

      await this.validateQuery(ctx)
      const { id } = ctx.params as { id: string }
      const entry = await requests().findOne({
        documentId: id,
        fields: [...REQUEST_FIELDS, ...REVIEW_FIELDS],
        populate: SAFE_POPULATE,
      })
      if (!entry) return ctx.notFound('Demande introuvable')

      const admin = isAdmin(user)
      if (entry.customer?.id !== user.id && !admin) return ctx.notFound('Demande introuvable')

      return { data: toResponse(entry, admin) }
    },

    async create(ctx) {
      const user = ctx.state.user as User | null
      if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) {
        return ctx.unauthorized('Authentification requise')
      }

      const parsed = parseSubmission((ctx.request.body as { data?: unknown })?.data)
      if ('error' in parsed) return ctx.badRequest(parsed.error)
      const input = parsed.data

      const base = {
        type: input.type,
        description: input.description,
        status: 'pending',
        customer: user.id,
      }

      if (input.kind === 'legacy' && !input.photos) {
        // The pre-existing public-site flow remains compatible. The designated
        // staging customers cannot bypass the new required photos via that route.
        if (photoPreviewEnabled(process.env) && isPhotoCustomer(await findUser(user.id), user.id)) return ctx.badRequest('Ajoutez les photos de face et de fond de la montre')
        const watch = await legacyWatches().findOne({
          documentId: input.watchFileDocumentId,
          fields: ['reference'],
          populate: LEGACY_POPULATE,
        })
        if (!canAccessLegacy(watch, user.id)) return ctx.notFound('Dossier montre introuvable')

        const label = [watch.product?.name?.trim(), watch.reference?.trim()].filter(Boolean).join(' - ')
        const entry = await requests().create({
          data: {
            ...base,
            watch_description: label.slice(0, 250) || null,
            watch_file: { connect: [{ documentId: input.watchFileDocumentId }] },
          },
          populate: SAFE_POPULATE,
        })
        ctx.status = 201
        return { data: toResponse(entry) }
      }

      // New Atelier submissions (including a historical watch selected in the
      // preview form) carry their own immutable photo set. No public media IDs.
      if (!photoPreviewEnabled(process.env)) return ctx.forbidden('Les nouvelles demandes Atelier ne sont pas encore activées')
      if (ctx.state.auth?.strategy?.name !== 'users-permissions' || !isPhotoCustomer(await findUser(user.id), user.id)) {
        return ctx.forbidden('Parcours réservé aux comptes de test')
      }
      if (!input.photos || !input.submissionId) return ctx.badRequest('Ajoutez les photos de face et de fond de la montre')

      const submissionKey = `${user.id}:${input.submissionId}`
      const submissionHash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
      const findSubmission = () => requests().findFirst({
        filters: {
          submission_key: { $eq: submissionKey },
          customer: { id: { $eq: user.id } },
        },
        populate: SAFE_POPULATE,
      })
      const replay = (entry: any) => {
        if (entry.submission_hash !== submissionHash) {
          ctx.status = 409
          return { error: { message: 'Identifiant de soumission déjà utilisé' } }
        }
        ctx.status = 200
        return { data: toResponse(entry), replayed: true }
      }

      const prior = await findSubmission()
      if (prior) return replay(prior)

      const sanitizedPhotos = await sanitizePhotos(input.photos)
      if (!sanitizedPhotos) return ctx.badRequest('Photos JPEG invalides ou trop volumineuses')

      try {
        const result = await strapi.db.transaction(async () => {
          const existing = await findSubmission()
          if (existing) return { entry: existing, replayed: true }

          let watch: any
          let label: string
          let association: Record<string, unknown>
          if (input.kind === 'legacy') {
            watch = await legacyWatches().findOne({
              documentId: input.watchFileDocumentId,
              fields: ['reference'],
              populate: LEGACY_POPULATE,
            })
            if (!canAccessLegacy(watch, user.id)) return { denied: true }
            label = [watch.product?.name?.trim(), watch.reference?.trim()].filter(Boolean).join(' - ')
            association = { watch_file: { connect: [{ documentId: input.watchFileDocumentId }] } }
          } else if (input.kind === 'new') {
            watch = await watches().create({
              data: {
                ...input.watch,
                reference: `MGP-M-${randomUUID()}`,
                source: 'service_request',
                customer: user.id,
              },
            })
            label = watchLabel(watch)
            association = { customer_watch: { connect: [{ documentId: watch.documentId }] }, review_status: 'submitted', review_version: 0 }
          } else {
            watch = await watches().findOne({
              documentId: input.customerWatchDocumentId,
              fields: WATCH_FIELDS,
              populate: { customer: { fields: ['id'] } },
            })
            if (!watch || watch.customer?.id !== user.id) return { denied: true }
            label = watchLabel(watch)
            association = { customer_watch: { connect: [{ documentId: watch.documentId }] }, review_status: 'submitted', review_version: 0 }
          }

          const entry = await requests().create({
            data: {
              ...base,
              ...association,
              watch_description: label.slice(0, 250) || null,
              atelier_photo_count: sanitizedPhotos.length,
              submission_key: submissionKey,
              submission_hash: submissionHash,
            },
            populate: SAFE_POPULATE,
          })
          // Request, watch (if new) and all photos commit or roll back together.
          for (const [position, content] of sanitizedPhotos.entries()) {
            await privatePhotos().create({ data: {
              photo_key: `${entry.documentId}:${position}`,
              request: { connect: [{ documentId: entry.documentId }] },
              customer: user.id, position, content,
            } })
          }
          return { entry, replayed: false }
        })
        if ('denied' in result) return ctx.notFound('Fiche montre introuvable')
        if (result.replayed) return replay(result.entry)
        ctx.status = 201
        return { data: toResponse(result.entry), replayed: false }
      } catch (error) {
        // A concurrent request can win the unique submission key. The failed
        // transaction rolls back its watch; only the committed request is returned.
        const existing = await findSubmission()
        if (existing) return replay(existing)
        throw error
      }
    },

    async update(ctx) {
      if (!canManage(ctx)) return ctx.forbidden('Accès réservé à l’atelier')
      const current = await requests().findOne({
        documentId: ctx.params.id, fields: ['review_status'], populate: { customer_watch: { fields: ['reference'] } },
      })
      if (current?.customer_watch || current?.review_status) return ctx.forbidden('Utiliser les décisions Atelier pour cette demande')
      const data = (ctx.request.body as { data?: unknown })?.data
      if (!isRecord(data) || Object.keys(data).some((key) => !['status', 'admin_response'].includes(key))) {
        return ctx.badRequest('Modification non autorisée')
      }
      if (typeof data.status !== 'string' || !REQUEST_STATUSES.includes(data.status as (typeof REQUEST_STATUSES)[number])) {
        return ctx.badRequest('Statut invalide')
      }
      if (data.admin_response !== undefined && data.admin_response !== null &&
        (typeof data.admin_response !== 'string' || data.admin_response.length > 4000)) {
        return ctx.badRequest('Réponse atelier invalide')
      }
      return super.update(ctx)
    },

    async delete(ctx) {
      if (!canManage(ctx)) return ctx.forbidden('Accès réservé à l’atelier')
      const current = await requests().findOne({
        documentId: ctx.params.id, fields: ['review_status', 'atelier_photo_count'], populate: { customer_watch: { fields: ['reference'] } },
      })
      if (current?.customer_watch || current?.review_status || current?.atelier_photo_count) return ctx.forbidden('Suppression interdite pour une demande Atelier avec historique')
      return super.delete(ctx)
    },
  }
})
