/**
 * watch-file controller
 * Les clients ne peuvent voir que leurs propres dossiers (IDOR prevention)
 */

import { factories } from '@strapi/strapi'

type UID = 'api::watch-file.watch-file'
const MODEL_UID: UID = 'api::watch-file.watch-file'

function mergePopulate(
  queryPopulate: unknown,
  requiredPopulate: Record<string, unknown>
) {
  if (!queryPopulate) return requiredPopulate
  if (queryPopulate === '*') return queryPopulate

  if (Array.isArray(queryPopulate)) {
    return Array.from(
      new Set([...queryPopulate, ...Object.keys(requiredPopulate)])
    )
  }

  if (typeof queryPopulate === 'string') {
    return Array.from(
      new Set([queryPopulate, ...Object.keys(requiredPopulate)])
    )
  }

  if (typeof queryPopulate === 'object') {
    return {
      ...(queryPopulate as Record<string, unknown>),
      ...requiredPopulate,
    }
  }

  return requiredPopulate
}

export default factories.createCoreController(MODEL_UID, ({ strapi }) => ({
  async find(ctx) {
    const user = ctx.state.user as { id: number; email?: string } | null
    if (!user) return ctx.unauthorized('Authentification requise')

    const adminEmail = process.env.ADMIN_EMAIL
    const isAdmin =
      adminEmail && user.email?.toLowerCase() === adminEmail.toLowerCase()
    const adminAll = ctx.query.adminAll === 'true'

    await this.validateQuery(ctx)
    const sanitizedQuery = await this.sanitizeQuery(ctx)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entries = await (strapi.documents(MODEL_UID) as any).findMany({
      ...sanitizedQuery,
      ...(isAdmin && adminAll
        ? {}
        : {
            filters: {
              $or: [
                { customer: { id: { $eq: user.id } } },
                { sharedCustomers: { id: { $eq: user.id } } },
              ],
            },
          }),
      populate: mergePopulate(sanitizedQuery.populate, {
        publicBeforeImage: true,
        publicAfterImage: true,
        order: true,
        product: true,
      }),
    })

    const safeEntries = entries.map((entry: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(entry).filter(([key]) => key !== 'sharedCustomers')
      )
    )

    return { data: safeEntries, meta: {} }
  },

  async findOne(ctx) {
    const user = ctx.state.user as { id: number; email?: string } | null

    const adminEmail = process.env.ADMIN_EMAIL
    const isAdmin =
      adminEmail && user?.email?.toLowerCase() === adminEmail.toLowerCase()

    const { id } = ctx.params as { id: string }
    await this.validateQuery(ctx)
    const sanitizedQuery = await this.sanitizeQuery(ctx)

    // Public (unauthenticated) access: allowed but sensitive relations are stripped.
    if (!user) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const entry = await (strapi.documents(MODEL_UID) as any).findOne({
        documentId: id,
        populate: sanitizedQuery.populate,
      })

      if (!entry) return ctx.notFound('Dossier introuvable')

      // Strip sensitive fields even if accidentally populated by the caller.
      const PRIVATE_FIELDS = new Set(['customer', 'sharedCustomers', 'order'])
      const publicEntry = Object.fromEntries(
        Object.entries(entry as Record<string, unknown>).filter(
          ([key]) => !PRIVATE_FIELDS.has(key)
        )
      )
      return { data: publicEntry }
    }

    // Authenticated access: enforce ownership / admin check.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entry = await (strapi.documents(MODEL_UID) as any).findOne({
      documentId: id,
      populate: mergePopulate(sanitizedQuery.populate, {
        customer: true,
        sharedCustomers: { fields: ['id'] },
        product: true,
      }),
    })

    if (!entry) return ctx.notFound('Dossier introuvable')

    const customerId = (entry.customer as { id: number } | null)?.id
    const sharedCustomers = entry.sharedCustomers as
      | Array<{ id: number }>
      | undefined
    const hasSharedAccess = sharedCustomers?.some(
      (customer) => customer.id === user.id
    )
    if (customerId !== user.id && !hasSharedAccess && !isAdmin) {
      return ctx.forbidden('Accès refusé')
    }

    return {
      data: {
        ...(entry as Record<string, unknown>),
        sharedCustomers: hasSharedAccess ? [{ id: user.id }] : [],
      },
    }
  },

  /**
   * Called by Next.js webhook and usable as manual fallback.
   * Shares an existing watch-file with a Strapi user account and optionally links an order.
   *
   * Body (minimum):
   * - one watch-file selector: watchFileDocumentId OR productDocumentId
   * - one customer selector: customerId OR customerDocumentId OR customerEmail
   * Optional: orderDocumentId
   */
  async assignCustomer(ctx) {
    const configuredAssignSecret = process.env.CLAIM_ASSIGN_SECRET
    if (!configuredAssignSecret) {
      strapi.log.error(
        '[watch-file.assignCustomer] CLAIM_ASSIGN_SECRET missing'
      )
      return ctx.internalServerError('Configuration serveur manquante')
    }

    const providedAssignSecret = ctx.request.headers[
      'x-claim-assign-secret'
    ]
    const assignSecretHeader = Array.isArray(providedAssignSecret)
      ? providedAssignSecret[0]
      : providedAssignSecret

    if (
      !assignSecretHeader ||
      typeof assignSecretHeader !== 'string' ||
      assignSecretHeader !== configuredAssignSecret
    ) {
      return ctx.unauthorized('Accès refusé')
    }

    const {
      watchFileDocumentId,
      watchFileId,
      productDocumentId,
      customerId,
      customerDocumentId,
      customerEmail,
      orderDocumentId,
    } =
      ctx.request.body as {
        watchFileDocumentId?: string
        watchFileId?: number | string
        productDocumentId?: string
        customerId?: number | string
        customerDocumentId?: string
        customerEmail?: string
        orderDocumentId?: string
      }

    if (!watchFileDocumentId && !watchFileId && !productDocumentId) {
      return ctx.badRequest(
        'watchFileDocumentId, watchFileId or productDocumentId is required'
      )
    }

    if (!customerId && !customerDocumentId && !customerEmail) {
      return ctx.badRequest(
        'customerId, customerDocumentId or customerEmail is required'
      )
    }

    const parsedWatchFileId =
      typeof watchFileId === 'string'
        ? Number.parseInt(watchFileId, 10)
        : watchFileId

    if (
      watchFileId !== undefined &&
      watchFileId !== null &&
      (typeof parsedWatchFileId !== 'number' ||
        !Number.isInteger(parsedWatchFileId) ||
        parsedWatchFileId <= 0)
    ) {
      return ctx.badRequest('watchFileId must be a positive integer')
    }

    // Find the Strapi user from one of the provided identifiers.
    let users: Array<{ id: number; documentId?: string; email?: string }> = []
    const parsedCustomerId =
      typeof customerId === 'string' ? Number.parseInt(customerId, 10) : customerId

    if (typeof parsedCustomerId === 'number' && Number.isInteger(parsedCustomerId)) {
      users = await strapi
        .query('plugin::users-permissions.user')
        .findMany({ where: { id: parsedCustomerId }, limit: 1, select: ['id', 'documentId', 'email'] })
    } else if (customerDocumentId) {
      users = await strapi
        .query('plugin::users-permissions.user')
        .findMany({
          where: { documentId: customerDocumentId },
          limit: 1,
          select: ['id', 'documentId', 'email'],
        })
    } else if (customerEmail) {
      users = await strapi
        .query('plugin::users-permissions.user')
        .findMany({
          where: { email: { $eqi: customerEmail } },
          limit: 1,
          select: ['id', 'documentId', 'email'],
        })
    }

    const user = users[0] as
      | { id: number; documentId?: string; email?: string }
      | undefined

    if (!user) {
      // Not an error — user may not exist yet.
      return ctx.send({ success: false, reason: 'user_not_found' })
    }

    let watchFile:
      | {
          documentId: string
          customer?: { id: number } | null
          sharedCustomers?: Array<{ id: number }>
        }
      | undefined

    if (watchFileDocumentId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      watchFile = await (strapi.documents(MODEL_UID) as any).findOne({
        documentId: watchFileDocumentId,
        populate: {
          customer: true,
          sharedCustomers: { fields: ['id'] },
        },
      })
    } else if (typeof parsedWatchFileId === 'number' && Number.isInteger(parsedWatchFileId)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const watchFiles = await (strapi.documents(MODEL_UID) as any).findMany({
        filters: { id: { $eq: parsedWatchFileId } },
        populate: {
          customer: true,
          sharedCustomers: { fields: ['id'] },
        },
        limit: 1,
      })
      watchFile = watchFiles[0] as
        | {
            documentId: string
            customer?: { id: number } | null
            sharedCustomers?: Array<{ id: number }>
          }
        | undefined
    } else {
      // Find the watch-file linked to this product
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const watchFiles = await (strapi.documents(MODEL_UID) as any).findMany({
        filters: { product: { documentId: { $eq: productDocumentId } } },
        populate: {
          customer: true,
          sharedCustomers: { fields: ['id'] },
        },
        limit: 1,
      })
      watchFile = watchFiles[0] as
        | {
            documentId: string
            customer?: { id: number } | null
            sharedCustomers?: Array<{ id: number }>
          }
        | undefined
    }

    if (!watchFile) {
      return ctx.send({ success: false, reason: 'watch_file_not_found' })
    }

    const alreadyLinked =
      watchFile.customer?.id === user.id ||
      watchFile.sharedCustomers?.some((customer) => customer.id === user.id) ===
        true
    if (alreadyLinked && !orderDocumentId) {
      return ctx.send({
        success: true,
        watchFileDocumentId: watchFile.documentId,
        customerId: user.id,
        customerDocumentId: user.documentId ?? null,
        customerEmail: user.email ?? null,
      })
    }

    const updateData: Record<string, unknown> = alreadyLinked
      ? {}
      : { sharedCustomers: { connect: [user.id] } }
    if (orderDocumentId) {
      updateData.order = { connect: [{ documentId: orderDocumentId }] }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (strapi.documents(MODEL_UID) as any).update({
      documentId: watchFile.documentId,
      data: updateData,
    })

    return ctx.send({
      success: true,
      watchFileDocumentId: watchFile.documentId,
      customerId: user.id,
      customerDocumentId: user.documentId ?? null,
      customerEmail: user.email ?? null,
    })
  },

  // create/update/delete are admin-only — no override needed, permissions enforced via Strapi roles
}))
