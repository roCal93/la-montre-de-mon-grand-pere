import { formatPrice } from '@/lib/currency'
import {
  asText,
  formatFrDate,
  normalizeCurrency,
  splitAddressLines,
  type InvoicePdfData,
} from '@/lib/invoice-pdf'

// Maps a Strapi `invoice` (Facture personnalisée) document to the shared PDF model.

export interface CustomInvoiceLine {
  label: string
  description?: string | null
  quantity: number
  unitPrice: number
  total?: number
}

export interface CustomInvoice {
  documentId: string
  invoiceNumber?: string | null
  invoiceDate?: string | null
  invoice_status?: string | null
  createdAt?: string
  customerName: string
  customerEmail?: string | null
  customerPhone?: string | null
  customerAddress?: string | null
  customer?: { email?: string | null } | null
  watchFile?: {
    reference?: string | null
    marque?: string | null
    modele?: string | null
  } | null
  lineItems: CustomInvoiceLine[]
  discountType?: 'montant' | 'pourcentage' | null
  discountValue?: number | null
  discountLabel?: string | null
  subtotal?: number | null
  discountAmount?: number | null
  total?: number | null
  currency?: string | null
  paymentMethod?: string | null
  paidAt?: string | null
  notes?: string | null
}

const STATUS_LABELS: Record<string, string> = {
  brouillon: 'Brouillon',
  emise: 'En attente de règlement',
  payee: 'Réglée',
  annulee: 'Annulée',
}

const toNumber = (value: unknown): number => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value)
        : NaN
  return Number.isFinite(parsed) ? parsed : 0
}

export function getCustomInvoiceNumber(invoice: CustomInvoice): string {
  const configured = asText(invoice.invoiceNumber, '')
  if (configured) return configured
  return `FAC-${asText(invoice.documentId, 'INCONNU').slice(-8).toUpperCase()}`
}

export function customInvoiceToPdfData(invoice: CustomInvoice): InvoicePdfData {
  const lines = Array.isArray(invoice.lineItems) ? invoice.lineItems : []

  const computedSubtotal = lines.reduce(
    (sum, line) => sum + toNumber(line.unitPrice) * (toNumber(line.quantity) || 0),
    0
  )
  const subtotal =
    invoice.subtotal === null || invoice.subtotal === undefined
      ? computedSubtotal
      : toNumber(invoice.subtotal)
  const discountAmount = Math.max(0, toNumber(invoice.discountAmount))
  const total =
    invoice.total === null || invoice.total === undefined
      ? Math.max(0, subtotal - discountAmount)
      : toNumber(invoice.total)

  const currency = normalizeCurrency(invoice.currency)
  const customerEmail =
    asText(invoice.customerEmail, '') || asText(invoice.customer?.email, '')
  const customerPhone = asText(invoice.customerPhone, '')
  const addressLines = splitAddressLines(asText(invoice.customerAddress, ''))

  const metaLines: string[] = []
  const watchReference = asText(invoice.watchFile?.reference, '')
  if (watchReference) {
    const watchLabel = [
      asText(invoice.watchFile?.marque, ''),
      asText(invoice.watchFile?.modele, ''),
    ]
      .filter(Boolean)
      .join(' ')
    metaLines.push(
      `Dossier montre : ${watchReference}${watchLabel ? ` – ${watchLabel}` : ''}`
    )
  }

  const totalRows: InvoicePdfData['totalRows'] = [
    { label: 'Sous-total', value: formatPrice(subtotal, currency) },
  ]
  if (discountAmount > 0) {
    const discountLabel = asText(invoice.discountLabel, '')
    const discountDetail = discountLabel
      ? ` (${discountLabel})`
      : invoice.discountType === 'pourcentage'
        ? ` (${toNumber(invoice.discountValue)} %)`
        : ''
    totalRows.push({
      label: `Remise${discountDetail}`,
      value: `- ${formatPrice(discountAmount, currency)}`,
    })
  }

  const footerLines: string[] = []
  const paymentMethod = asText(invoice.paymentMethod, '')
  if (paymentMethod) footerLines.push(`Paiement : ${paymentMethod}`)
  if (invoice.paidAt) {
    footerLines.push(`Date de règlement : ${formatFrDate(invoice.paidAt)}`)
  } else {
    const status = STATUS_LABELS[asText(invoice.invoice_status, '')]
    if (status) footerLines.push(`Statut : ${status}`)
  }

  return {
    invoiceNumber: getCustomInvoiceNumber(invoice),
    issuedOn: formatFrDate(invoice.invoiceDate || invoice.createdAt),
    metaLines,
    customer: {
      name: asText(invoice.customerName, 'Client'),
      lines: [
        ...(customerEmail ? [customerEmail] : []),
        ...(customerPhone ? [customerPhone] : []),
      ],
      addressLabel: 'Adresse',
      addressLines,
    },
    lines: lines.map((line) => {
      const description = asText(line.description, '')
      return {
        label: `${asText(line.label, 'Prestation')}${description ? `\n${description}` : ''}`,
        quantity: toNumber(line.quantity) || 0,
        unitPrice: toNumber(line.unitPrice),
      }
    }),
    totalRows,
    total,
    currency,
    notes: asText(invoice.notes, '') || undefined,
    footerLines,
  }
}
