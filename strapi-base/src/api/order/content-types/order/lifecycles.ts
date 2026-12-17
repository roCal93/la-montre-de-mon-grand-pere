/**
 * Order lifecycles
 * After an order is created (via Stripe webhook), auto-assign the watch-file
 * linked to each purchased product to the buyer's Strapi user account.
 */

import {
  SENDER_PLAIN_EMAIL_RE,
  escapeHtml,
  formatAmount,
  sendResendEmail as sendSharedResendEmail,
  toText,
} from '../../../../utils/resend-email'

type WatchFileUID = 'api::watch-file.watch-file'
const WATCH_FILE_UID: WatchFileUID = 'api::watch-file.watch-file'

const ORDER_STATUS_LABELS: Record<string, string> = {
  commande_confirmee: 'Commande confirmée',
  en_preparation: 'En préparation',
  commande_expediee: 'Commande expédiée',
  commande_terminee: 'Commande terminée',
}

const sendResendEmail = (payload: Parameters<typeof sendSharedResendEmail>[0]) =>
  sendSharedResendEmail(payload, '[order lifecycle]')

const statusLabel = (status: unknown): string => {
  const key = toText(status)
  return ORDER_STATUS_LABELS[key] ?? key
}

async function getOrderInvoiceAttachment(
  orderDocumentId: string
): Promise<{ filename: string; content: string } | undefined> {
  const invoiceApiUrl = toText(process.env.ORDER_INVOICE_API_URL)
  const invoiceServiceToken = toText(process.env.ORDER_INVOICE_SERVICE_TOKEN)

  if (!invoiceApiUrl || !invoiceServiceToken) {
    strapi.log.warn(
      '[order lifecycle] Invoice attachment skipped: missing ORDER_INVOICE_API_URL or ORDER_INVOICE_SERVICE_TOKEN'
    )
    return undefined
  }

  // Fetch order data directly from the local Strapi DB — no HTTP round-trip back to Strapi
  let orderData: Record<string, unknown>
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const found = await (strapi.documents('api::order.order') as any).findOne({
      documentId: orderDocumentId,
      populate: { lineItems: true, shippingAddress: true },
    })
    if (!found) {
      strapi.log.warn(
        `[order lifecycle] Invoice attachment skipped: order ${orderDocumentId} not found in DB`
      )
      return undefined
    }
    orderData = found as Record<string, unknown>
  } catch (dbError) {
    strapi.log.warn('[order lifecycle] Invoice attachment skipped: DB fetch error', dbError)
    return undefined
  }

  const baseUrl = invoiceApiUrl.replace(/\/+$/g, '')
  const invoiceUrl = `${baseUrl}/api/invoice/${encodeURIComponent(orderDocumentId)}`

  try {
    const response = await fetch(invoiceUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${invoiceServiceToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(orderData),
    })

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      strapi.log.warn(
        `[order lifecycle] Invoice attachment skipped: POST failed (${response.status}) ${errorText}`
      )
      return undefined
    }

    const result = (await response.json()) as { filename?: string; content?: string }

    if (
      typeof result.filename !== 'string' ||
      typeof result.content !== 'string' ||
      !result.content
    ) {
      strapi.log.warn(
        '[order lifecycle] Invoice attachment skipped: invalid response from invoice endpoint'
      )
      return undefined
    }

    return {
      filename: result.filename,
      content: result.content,
    }
  } catch (error) {
    strapi.log.warn('[order lifecycle] Invoice attachment skipped: unexpected error', error)
    return undefined
  }
}

type OrderLineItem = {
  productName?: string
  quantity?: number
  total?: number
}

type LifecycleOrder = {
  documentId?: string
  customerEmail?: string
  customerName?: string
  customer?: { id?: number } | null
  order_status?: string
  total?: number
  currency?: string
  lineItems?: OrderLineItem[]
}

async function sendOrderConfirmationEmail(order: LifecycleOrder): Promise<void> {
  const to = toText(order.customerEmail)
  if (!to) return
  const orderDocumentId = toText(order.documentId)

  const ref = toText(order.documentId, 'INCONNUE').slice(-8).toUpperCase()
  const customerName = toText(order.customerName, 'Client')
  const total = formatAmount(order.total, order.currency)
  const status = statusLabel(order.order_status)
  const items = Array.isArray(order.lineItems) ? order.lineItems : []
  const invoiceAttachment = orderDocumentId
    ? await getOrderInvoiceAttachment(orderDocumentId)
    : undefined

  const linesHtml =
    items.length > 0
      ? `<ul>${items
          .map((item) => {
            const name = escapeHtml(toText(item.productName, 'Produit'))
            const qty = typeof item.quantity === 'number' ? item.quantity : 1
            return `<li>${name} x ${qty}</li>`
          })
          .join('')}</ul>`
      : '<p>Détails disponibles dans votre espace client.</p>'

  const subject = `Commande confirmée #${ref}`
  const html = `
    <p>Bonjour ${escapeHtml(customerName)},</p>
    <p>Votre commande a bien été enregistrée.</p>
    <p><strong>Référence :</strong> #${escapeHtml(ref)}<br/>
    <strong>Statut:</strong> ${escapeHtml(status)}<br/>
    <strong>Total:</strong> ${escapeHtml(total)}</p>
    <p><strong>Articles:</strong></p>
    ${linesHtml}
    <p>Merci pour votre confiance,<br/>La Montre de Mon Grand-Père</p>
  `
  const text = `Bonjour ${customerName},\n\nVotre commande a bien été enregistrée.\nRéférence : #${ref}\nStatut : ${status}\nTotal : ${total}\n\nMerci pour votre confiance.\nLa Montre de Mon Grand-Père`

  await sendResendEmail({
    to,
    subject,
    html,
    text,
    attachments: invoiceAttachment ? [invoiceAttachment] : undefined,
  })
}

async function sendOrderStatusChangedEmail(params: {
  order: LifecycleOrder
  previousStatus: string
}): Promise<void> {
  const to = toText(params.order.customerEmail)
  if (!to) return

  const ref = toText(params.order.documentId, 'INCONNUE').slice(-8).toUpperCase()
  const customerName = toText(params.order.customerName, 'Client')
  const prevLabel = statusLabel(params.previousStatus)
  const nextLabel = statusLabel(params.order.order_status)

  const subject = `Mise à jour commande #${ref}`
  const html = `
    <p>Bonjour ${escapeHtml(customerName)},</p>
    <p>Le statut de votre commande <strong>#${escapeHtml(ref)}</strong> a été mis à jour.</p>
    <p><strong>Ancien statut :</strong> ${escapeHtml(prevLabel)}<br/>
    <strong>Nouveau statut :</strong> ${escapeHtml(nextLabel)}</p>
    <p>Merci,<br/>La Montre de Mon Grand-Père</p>
  `
  const text = `Bonjour ${customerName},\n\nLe statut de votre commande #${ref} a été mis à jour.\nAncien statut : ${prevLabel}\nNouveau statut : ${nextLabel}\n\nLa Montre de Mon Grand-Père`

  await sendResendEmail({ to, subject, html, text })
}

function getSellerRecipients(): string[] {
  const raw = toText(process.env.ORDER_SELLER_EMAIL) || toText(process.env.ADMIN_EMAIL)
  if (!raw) {
    strapi.log.info(
      '[order lifecycle] Seller sale email skipped: missing ORDER_SELLER_EMAIL (or ADMIN_EMAIL fallback)'
    )
    return []
  }

  const recipients = raw
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

  const validRecipients = recipients.filter((email) => SENDER_PLAIN_EMAIL_RE.test(email))

  if (validRecipients.length === 0) {
    strapi.log.warn(
      '[order lifecycle] Seller sale email skipped: ORDER_SELLER_EMAIL (or ADMIN_EMAIL fallback) is invalid. Expected "email@example.com" or a comma-separated list of emails.'
    )
    return []
  }

  return validRecipients
}

async function sendSellerSaleNotificationEmail(order: LifecycleOrder): Promise<void> {
  const recipients = getSellerRecipients()
  if (recipients.length === 0) return

  const ref = toText(order.documentId, 'INCONNUE').slice(-8).toUpperCase()
  const customerName = toText(order.customerName, 'Client')
  const customerEmail = toText(order.customerEmail, '-')
  const total = formatAmount(order.total, order.currency)
  const items = Array.isArray(order.lineItems) ? order.lineItems : []

  const linesHtml =
    items.length > 0
      ? `<ul>${items
          .map((item) => {
            const name = escapeHtml(toText(item.productName, 'Produit'))
            const qty = typeof item.quantity === 'number' ? item.quantity : 1
            return `<li>${name} x ${qty}</li>`
          })
          .join('')}</ul>`
      : '<p>Aucun détail article disponible.</p>'

  const linesText =
    items.length > 0
      ? items
          .map((item) => {
            const name = toText(item.productName, 'Produit')
            const qty = typeof item.quantity === 'number' ? item.quantity : 1
            return `- ${name} x ${qty}`
          })
          .join('\n')
      : '- Aucun détail article disponible.'

  const subject = `Nouvelle vente #${ref}`
  const html = `
    <p>Bonjour,</p>
    <p>Une nouvelle commande vient d'être validée.</p>
    <p><strong>Référence :</strong> #${escapeHtml(ref)}<br/>
    <strong>Acheteur:</strong> ${escapeHtml(customerName)} (${escapeHtml(customerEmail)})<br/>
    <strong>Total:</strong> ${escapeHtml(total)}</p>
    <p><strong>Articles:</strong></p>
    ${linesHtml}
    <p>La Montre de Mon Grand-Père</p>
  `
  const text = `Bonjour,\n\nUne nouvelle commande vient d'être validée.\nRéférence : #${ref}\nAcheteur : ${customerName} (${customerEmail})\nTotal : ${total}\n\nArticles :\n${linesText}\n\nLa Montre de Mon Grand-Père`

  await Promise.all(
    recipients.map(async (to) => {
      await sendResendEmail({ to, subject, html, text })
    })
  )
}

export default {
  async beforeUpdate(event: {
    params: {
      where?: { documentId?: string; id?: number }
      data?: { order_status?: string }
    }
    state: Record<string, unknown>
  }) {
    try {
      const nextStatus = event.params?.data?.order_status
      const documentId = event.params?.where?.documentId
      const entityId = event.params?.where?.id

      if (!nextStatus) {
        return
      }

      let previousStatus: unknown

      if (documentId) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const previousOrder = await (strapi.documents('api::order.order') as any).findOne({
          documentId,
          fields: ['order_status'],
        })
        previousStatus = previousOrder?.order_status
      } else if (typeof entityId === 'number') {
        const previousOrder = await strapi.db.query('api::order.order').findOne({
          where: { id: entityId },
          select: ['order_status'],
        })
        previousStatus = previousOrder?.order_status
      }

      event.state = event.state || {}
      event.state.previousOrderStatus = previousStatus
    } catch (err) {
      strapi.log.error('[order lifecycle] beforeUpdate error:', err)
    }
  },

  async afterCreate(event: {
    result: {
      documentId: string
      customerEmail?: string
      lineItems?: Array<{ productId?: string }>
    }
  }) {
    try {
      const { result } = event
      const orderDocumentId = result.documentId
      const customerEmail = result.customerEmail

      // Re-fetch the order with lineItems populated (components are not in event.result)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const order = await (strapi.documents('api::order.order') as any).findOne({
        documentId: orderDocumentId,
        fields: ['documentId', 'customerEmail', 'customerName', 'order_status', 'total', 'currency'],
        populate: ['lineItems', 'customer'],
      })
      const lineItems = (order?.lineItems ?? []) as Array<{ productId?: string }>

      try {
        await sendOrderConfirmationEmail({
          documentId: order?.documentId,
          customerEmail: order?.customerEmail,
          customerName: order?.customerName,
          order_status: order?.order_status,
          total: order?.total,
          currency: order?.currency,
          lineItems: order?.lineItems,
        })
      } catch (emailErr) {
        strapi.log.error('[order lifecycle] confirmation email error:', emailErr)
      }

      try {
        await sendSellerSaleNotificationEmail({
          documentId: order?.documentId,
          customerEmail: order?.customerEmail,
          customerName: order?.customerName,
          total: order?.total,
          currency: order?.currency,
          lineItems: order?.lineItems,
        })
      } catch (emailErr) {
        strapi.log.error('[order lifecycle] seller sale email error:', emailErr)
      }

      if (!lineItems.length) return

      const linkedCustomerId = order?.customer?.id
      if (!linkedCustomerId && !customerEmail) return

      // Prefer the authenticated checkout account; fall back to email for legacy orders.
      const users = linkedCustomerId
        ? await strapi
            .query('plugin::users-permissions.user')
            .findMany({
              where: { id: linkedCustomerId },
              limit: 1,
              select: ['id'],
            })
        : await strapi
            .query('plugin::users-permissions.user')
            .findMany({
              where: { email: { $eqi: customerEmail } },
              limit: 1,
              select: ['id'],
            })
      const user = users[0] as { id: number } | undefined

      if (!user) {
        strapi.log.info(
          `[order lifecycle] No Strapi user for ${customerEmail} — watch-file not assigned`
        )
        return
      }

      // Ensure the order itself is linked to the buyer account (not just customerEmail).
      if (!order?.customer) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (strapi.documents('api::order.order') as any).update({
          documentId: orderDocumentId,
          data: { customer: user.id },
        })
      }

      // For each purchased product, find the linked watch-file and assign it to the buyer
      await Promise.all(
        lineItems.map(async (item) => {
          const numericId = parseInt(item.productId ?? '', 10)
          if (isNaN(numericId)) return

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const watchFiles = await (strapi.documents(WATCH_FILE_UID) as any).findMany({
            filters: { product: { id: { $eq: numericId } } },
            limit: 1,
          })
          const watchFile = watchFiles[0] as { documentId: string } | undefined

          if (!watchFile) {
            strapi.log.warn(
              `[order lifecycle] No watch-file found for product id=${numericId}`
            )
            return
          }

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (strapi.documents(WATCH_FILE_UID) as any).update({
            documentId: watchFile.documentId,
            data: {
              customer: user.id,
              order: orderDocumentId,
            },
          })

          strapi.log.info(
            `[order lifecycle] Watch-file ${watchFile.documentId} assigned to user ${user.id} (${customerEmail})`
          )
        })
      )
    } catch (err) {
      // Never block order creation if watch-file assignment fails
      strapi.log.error('[order lifecycle] afterCreate error:', err)
    }
  },

  async afterUpdate(event: {
    params?: {
      data?: { order_status?: string }
    }
    result: {
      documentId?: string
      customerEmail?: string
      customerName?: string
      order_status?: string
    }
    state?: Record<string, unknown>
  }) {
    try {
      const previousStatus = toText(event.state?.previousOrderStatus)
      const nextStatus = toText(event.result?.order_status)
      const requestedStatus = toText(event.params?.data?.order_status)

      // Ignore updates that do not touch order_status.
      if (!requestedStatus) {
        return
      }

      if (!nextStatus || previousStatus === nextStatus) {
        return
      }

      await sendOrderStatusChangedEmail({
        order: {
          documentId: event.result.documentId,
          customerEmail: event.result.customerEmail,
          customerName: event.result.customerName,
          order_status: nextStatus,
        },
        previousStatus: previousStatus || 'inconnu',
      })
    } catch (err) {
      strapi.log.error('[order lifecycle] afterUpdate error:', err)
    }
  },
}
