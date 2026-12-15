/**
 * Invoice (Facture) lifecycles
 *
 * - beforeCreate / beforeUpdate: normalise line totals, compute subtotal /
 *   discount / total, assign an invoice number (FAC-YYYY-NNNN) when missing.
 * - afterCreate / afterUpdate: when the invoice is issued (status emise/payee),
 *   generate the PDF through the Next.js invoice endpoint, store it in the
 *   media library (field `pdf`) and e-mail it once to the customer.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  escapeHtml,
  formatAmount,
  sendResendEmail,
  toText,
} from '../../../../utils/resend-email'
import { INVOICE_LINE_ITEM_UID } from '../../utils/line-item-lifecycles'
import { computeInvoiceTotals, normalizeLineItems } from '../../utils/totals'

const INVOICE_UID = 'api::invoice.invoice'
const LOG_PREFIX = '[invoice lifecycle]'
const ISSUED_STATUSES = new Set(['emise', 'payee'])

// Keys written by this lifecycle (or by Strapi itself) that must not retrigger
// a PDF generation when they are the only fields of an update.
const INTERNAL_UPDATE_KEYS = new Set([
  'pdf',
  'sentAt',
  'updatedAt',
  'updatedBy',
  'createdAt',
  'createdBy',
  'publishedAt',
  'locale',
  'documentId',
  'id',
])

const INVOICE_STATUS_LABELS: Record<string, string> = {
  brouillon: 'Brouillon',
  emise: 'Émise',
  payee: 'Payée',
  annulee: 'Annulée',
}

type InvoiceData = Record<string, unknown> & {
  lineItems?: unknown
  discountType?: unknown
  discountValue?: unknown
  invoiceNumber?: unknown
  invoiceDate?: unknown
}

type InvoiceLine = {
  label?: string
  description?: string
  quantity?: number
  unitPrice?: number
  total?: number
}

type InvoiceRecord = {
  id: number
  documentId: string
  invoiceNumber?: string
  invoiceDate?: string
  invoice_status?: string
  customerName?: string
  customerEmail?: string
  customer?: { email?: string } | null
  lineItems?: InvoiceLine[]
  total?: number
  currency?: string
  sendEmail?: boolean
  sentAt?: string | null
  pdf?: { id: number } | null
}

// Cast: the generated Strapi types only include this UID after the next `strapi develop`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const documents = () => strapi.documents(INVOICE_UID as any) as any

// Default invoice date in the business time zone (the server runs in UTC).
function todayIsoDate(): string {
  const timeZone = toText(process.env.INVOICE_TIMEZONE, 'Europe/Paris')
  try {
    // en-CA yields YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

async function generateInvoiceNumber(): Promise<string> {
  const year = new Date().getFullYear()
  const prefix = `FAC-${year}-`

  const count = await strapi.db.query(INVOICE_UID).count({
    where: { invoiceNumber: { $startsWith: prefix } },
  })

  // Sequential by default; skip over numbers already taken (manual edits).
  for (let seq = count + 1; seq < count + 1000; seq += 1) {
    const candidate = `${prefix}${String(seq).padStart(4, '0')}`
    const existing = await strapi.db.query(INVOICE_UID).findOne({
      where: { invoiceNumber: candidate },
      select: ['id'],
    })
    if (!existing) return candidate
  }

  return `${prefix}${Date.now()}`
}

/**
 * At DB-lifecycle time Strapi has already persisted the components and replaced
 * `data.lineItems` with `[{ id, __pivot }]` references, so line values must be
 * read back from the component table.
 */
async function resolveLineItems(lineItemsData: unknown): Promise<InvoiceLine[] | null> {
  if (!Array.isArray(lineItemsData)) return null
  if (lineItemsData.length === 0) return []

  const ids = lineItemsData
    .map((entry) =>
      entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : entry
    )
    .filter((id): id is number | string => typeof id === 'number' || typeof id === 'string')

  // Raw values (no ids) can only come from direct DB usage: use them as-is.
  if (ids.length !== lineItemsData.length) {
    return normalizeLineItems(lineItemsData as Record<string, unknown>[]) as InvoiceLine[]
  }

  const rows = (await strapi.db.query(INVOICE_LINE_ITEM_UID).findMany({
    where: { id: { $in: ids } },
  })) as Record<string, unknown>[]

  return normalizeLineItems(rows) as InvoiceLine[]
}

function applyTotals(
  data: InvoiceData,
  lineItems: InvoiceLine[] | null,
  discount: { discountType?: unknown; discountValue?: unknown }
): void {
  if (!lineItems) return

  const totals = computeInvoiceTotals({
    lineItems,
    discountType: discount.discountType,
    discountValue: discount.discountValue,
  })

  data.subtotal = totals.subtotal
  data.discountAmount = totals.discountAmount
  data.total = totals.total
}

async function fetchInvoiceForPdf(documentId: string): Promise<InvoiceRecord | null> {
  const found = await documents().findOne({
    documentId,
    populate: {
      lineItems: true,
      customer: { fields: ['email', 'username'] },
      watchFile: { fields: ['reference', 'marque', 'modele'] },
      pdf: true,
    },
  })
  return (found as InvoiceRecord | null) ?? null
}

async function requestInvoicePdf(
  invoice: InvoiceRecord
): Promise<{ filename: string; content: string } | undefined> {
  const invoiceApiUrl = toText(process.env.ORDER_INVOICE_API_URL)
  const invoiceServiceToken = toText(process.env.ORDER_INVOICE_SERVICE_TOKEN)

  if (!invoiceApiUrl || !invoiceServiceToken) {
    strapi.log.warn(
      `${LOG_PREFIX} PDF skipped: missing ORDER_INVOICE_API_URL or ORDER_INVOICE_SERVICE_TOKEN`
    )
    return undefined
  }

  const baseUrl = invoiceApiUrl.replace(/\/+$/g, '')
  const url = `${baseUrl}/api/invoice/custom/${encodeURIComponent(invoice.documentId)}`

  // Never send the previous media object back to the renderer.
  const { pdf: _pdf, ...payload } = invoice

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${invoiceServiceToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    strapi.log.warn(
      `${LOG_PREFIX} PDF skipped: POST failed (${response.status}) ${errorText}`
    )
    return undefined
  }

  const result = (await response.json()) as { filename?: string; content?: string }
  if (typeof result.filename !== 'string' || typeof result.content !== 'string' || !result.content) {
    strapi.log.warn(`${LOG_PREFIX} PDF skipped: invalid response from invoice endpoint`)
    return undefined
  }

  return { filename: result.filename, content: result.content }
}

async function storeInvoicePdf(
  invoice: InvoiceRecord,
  pdf: { filename: string; content: string }
): Promise<void> {
  const buffer = Buffer.from(pdf.content, 'base64')
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'invoice-pdf-'))
  const filepath = path.join(tmpDir, pdf.filename)

  try {
    await writeFile(filepath, buffer)

    const uploadService = strapi.plugin('upload').service('upload')
    const uploaded = (await uploadService.upload({
      data: {
        fileInfo: {
          name: pdf.filename,
          caption: `Facture ${toText(invoice.invoiceNumber, invoice.documentId)}`,
          alternativeText: `Facture ${toText(invoice.invoiceNumber, invoice.documentId)}`,
        },
      },
      files: {
        filepath,
        originalFilename: pdf.filename,
        mimetype: 'application/pdf',
        size: buffer.length,
      },
    })) as Array<{ id: number }>

    const file = uploaded?.[0]
    if (!file?.id) {
      strapi.log.warn(`${LOG_PREFIX} PDF upload returned no file`)
      return
    }

    await documents().update({
      documentId: invoice.documentId,
      data: { pdf: file.id },
    })

    if (invoice.pdf?.id && invoice.pdf.id !== file.id) {
      try {
        const previous = await strapi.db
          .query('plugin::upload.file')
          .findOne({ where: { id: invoice.pdf.id } })
        if (previous) await uploadService.remove(previous)
      } catch (removeError) {
        strapi.log.warn(`${LOG_PREFIX} Could not remove previous PDF`, removeError)
      }
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function sendInvoiceEmail(
  invoice: InvoiceRecord,
  pdf: { filename: string; content: string }
): Promise<boolean> {
  const to = toText(invoice.customerEmail) || toText(invoice.customer?.email)
  if (!to) {
    strapi.log.info(`${LOG_PREFIX} Email skipped: no customer email on ${invoice.documentId}`)
    return false
  }

  const number = toText(invoice.invoiceNumber, invoice.documentId.slice(-8).toUpperCase())
  const customerName = toText(invoice.customerName, 'Client')
  const total = formatAmount(invoice.total, invoice.currency)
  const status = INVOICE_STATUS_LABELS[toText(invoice.invoice_status)] ?? toText(invoice.invoice_status)
  const lines = Array.isArray(invoice.lineItems) ? invoice.lineItems : []

  const linesHtml =
    lines.length > 0
      ? `<ul>${lines
          .map((line) => {
            const label = escapeHtml(toText(line.label, 'Prestation'))
            const qty = typeof line.quantity === 'number' ? line.quantity : 1
            return `<li>${label} x ${qty}</li>`
          })
          .join('')}</ul>`
      : ''
  const linesText = lines
    .map((line) => `- ${toText(line.label, 'Prestation')} x ${typeof line.quantity === 'number' ? line.quantity : 1}`)
    .join('\n')

  const subject = `Votre facture ${number}`
  const html = `
    <p>Bonjour ${escapeHtml(customerName)},</p>
    <p>Veuillez trouver ci-joint votre facture <strong>${escapeHtml(number)}</strong>.</p>
    <p><strong>Statut :</strong> ${escapeHtml(status)}<br/>
    <strong>Total :</strong> ${escapeHtml(total)}</p>
    ${linesHtml}
    <p>Merci pour votre confiance,<br/>La Montre de Mon Grand-Père</p>
  `
  const text = `Bonjour ${customerName},\n\nVeuillez trouver ci-joint votre facture ${number}.\nStatut : ${status}\nTotal : ${total}\n${linesText ? `\n${linesText}\n` : ''}\nMerci pour votre confiance.\nLa Montre de Mon Grand-Père`

  // False when the sender is not configured: sentAt must stay empty so the
  // e-mail goes out once the configuration is fixed.
  return sendResendEmail(
    { to, subject, html, text, attachments: [pdf] },
    LOG_PREFIX
  )
}

async function processIssuedInvoice(documentId: string): Promise<void> {
  const invoice = await fetchInvoiceForPdf(documentId)
  if (!invoice) {
    strapi.log.warn(`${LOG_PREFIX} Invoice ${documentId} not found`)
    return
  }
  if (!ISSUED_STATUSES.has(toText(invoice.invoice_status))) return

  const pdf = await requestInvoicePdf(invoice)
  if (!pdf) return

  try {
    await storeInvoicePdf(invoice, pdf)
  } catch (uploadError) {
    strapi.log.error(`${LOG_PREFIX} PDF upload failed for ${documentId}`, uploadError)
  }

  if (invoice.sendEmail === false || invoice.sentAt) return

  try {
    const sent = await sendInvoiceEmail(invoice, pdf)
    if (sent) {
      await documents().update({
        documentId: invoice.documentId,
        data: { sentAt: new Date().toISOString() },
      })
    }
  } catch (emailError) {
    strapi.log.error(`${LOG_PREFIX} Email failed for ${documentId}`, emailError)
  }
}

function touchesInvoiceContent(data: Record<string, unknown> | undefined): boolean {
  if (!data) return false
  return Object.keys(data).some((key) => !INTERNAL_UPDATE_KEYS.has(key))
}

export default {
  async beforeCreate(event: { params: { data?: InvoiceData } }) {
    const data = (event.params.data ?? {}) as InvoiceData

    if (!toText(data.invoiceDate)) data.invoiceDate = todayIsoDate()
    if (!toText(data.invoiceNumber)) data.invoiceNumber = await generateInvoiceNumber()

    try {
      applyTotals(data, await resolveLineItems(data.lineItems), data)
    } catch (err) {
      strapi.log.warn(`${LOG_PREFIX} Could not compute totals on create`, err)
    }

    event.params.data = data
  },

  async beforeUpdate(event: {
    params: { where?: Record<string, unknown>; data?: InvoiceData }
  }) {
    const data = (event.params.data ?? {}) as InvoiceData

    if ('invoiceNumber' in data && !toText(data.invoiceNumber)) {
      data.invoiceNumber = await generateInvoiceNumber()
    }

    const touchesTotals =
      'lineItems' in data || 'discountType' in data || 'discountValue' in data
    if (!touchesTotals) {
      event.params.data = data
      return
    }

    try {
      let lineItems = await resolveLineItems(data.lineItems)
      let discountType = data.discountType
      let discountValue = data.discountValue

      // Partial updates (API) may omit lines or discount: fall back to stored values.
      if (!lineItems || !('discountType' in data) || !('discountValue' in data)) {
        const current = await strapi.db.query(INVOICE_UID).findOne({
          where: event.params.where ?? {},
          populate: ['lineItems'],
        })
        if (current) {
          if (!lineItems) lineItems = await resolveLineItems(current.lineItems)
          if (!('discountType' in data)) discountType = current.discountType
          if (!('discountValue' in data)) discountValue = current.discountValue
        }
      }

      applyTotals(data, lineItems, { discountType, discountValue })
    } catch (err) {
      strapi.log.warn(`${LOG_PREFIX} Could not compute totals on update`, err)
    }

    event.params.data = data
  },

  async afterCreate(event: { result?: { documentId?: string; invoice_status?: string } }) {
    const documentId = toText(event.result?.documentId)
    if (!documentId) return
    if (!ISSUED_STATUSES.has(toText(event.result?.invoice_status))) return

    try {
      await processIssuedInvoice(documentId)
    } catch (err) {
      strapi.log.error(`${LOG_PREFIX} afterCreate error:`, err)
    }
  },

  async afterUpdate(event: {
    params: { data?: Record<string, unknown> }
    result?: { documentId?: string; invoice_status?: string }
  }) {
    const documentId = toText(event.result?.documentId)
    if (!documentId) return
    if (!touchesInvoiceContent(event.params?.data)) return
    if (!ISSUED_STATUSES.has(toText(event.result?.invoice_status))) return

    try {
      await processIssuedInvoice(documentId)
    } catch (err) {
      strapi.log.error(`${LOG_PREFIX} afterUpdate error:`, err)
    }
  },
}
