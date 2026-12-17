import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { formatPrice } from '@/lib/currency'
import {
  InvoiceIssuerConfigError,
  asText,
  formatFrDate,
  formatInternalReference,
  getPaymentMethodLabel,
  isInvoiceServiceRequest,
  isPdfTimeoutError,
  normalizeCurrency,
  renderInvoicePdfBuffer,
  type InvoicePdfData,
} from '@/lib/invoice-pdf'

export const runtime = 'nodejs'

interface LineItem {
  productName: string
  productSlug: string
  quantity: number
  unitPrice: number
  total: number
  description?: string
}

interface ShippingAddress {
  firstName: string
  lastName: string
  address1: string
  address2?: string
  city: string
  postalCode: string
  country: string
  phone?: string
}

interface Order {
  documentId: string
  order_status: string
  createdAt: string
  paidAt?: string
  customerEmail: string
  customerName: string
  lineItems: LineItem[]
  shippingAddress: ShippingAddress
  subtotal: number
  shippingCost: number
  total: number
  currency?: string
}

function getInvoiceNumber(order: Order): string {
  const createdAt = new Date(order.createdAt)
  const invoiceDate = Number.isNaN(createdAt.getTime()) ? new Date() : createdAt
  const datePart = invoiceDate.toISOString().slice(0, 10).replace(/-/g, '')
  const suffix = asText(order.documentId, 'INCONNU').slice(-8).toUpperCase()

  return `FAC-${datePart}-${suffix}`
}

function orderToPdfData(order: Order): InvoicePdfData {
  const orderReference = asText(order.documentId, 'INCONNU')
    .slice(-8)
    .toUpperCase()
  const lineItems = Array.isArray(order.lineItems) ? order.lineItems : []
  const shippingAddress = order.shippingAddress ?? null
  const shippingFullName = shippingAddress
    ? `${asText(shippingAddress.firstName, '')} ${asText(shippingAddress.lastName, '')}`.trim()
    : ''
  const shippingPhone = asText(shippingAddress?.phone, '')
  const currency = normalizeCurrency(order.currency)

  const addressLines = shippingAddress
    ? [
        shippingFullName || 'Client',
        asText(shippingAddress.address1, '-'),
        ...(shippingAddress.address2 ? [shippingAddress.address2] : []),
        `${asText(shippingAddress.postalCode, '')} ${asText(shippingAddress.city, '')} – ${asText(shippingAddress.country, 'FR')}`,
      ]
    : []

  return {
    invoiceNumber: getInvoiceNumber(order),
    issuedOn: formatFrDate(order.createdAt),
    metaLines: [`Réf. commande : #${orderReference}`],
    customer: {
      name: asText(order.customerName, 'Client'),
      lines: [
        asText(order.customerEmail, '-'),
        ...(shippingPhone ? [shippingPhone] : []),
      ],
      addressLabel: 'Adresse de livraison',
      addressLines,
    },
    lines: lineItems.map((item) => {
      const ref = formatInternalReference(item.productSlug)
      return {
        label: `${asText(item.productName, 'Montre')}${ref ? `\n${ref}` : ''}${item.description ? `\n${item.description}` : ''}`,
        quantity: Number(item.quantity) || 0,
        unitPrice: Number(item.unitPrice) || 0,
      }
    }),
    totalRows: [
      { label: 'Sous-total', value: formatPrice(order.subtotal, currency) },
      {
        label: 'Livraison',
        value:
          order.shippingCost === 0
            ? 'Offerte'
            : formatPrice(order.shippingCost, currency),
      },
    ],
    total: order.total,
    currency,
    footerLines: [
      `Paiement : ${getPaymentMethodLabel()}`,
      `Date de règlement : ${formatFrDate(order.paidAt || order.createdAt)}`,
    ],
  }
}

function pdfErrorResponse(error: unknown, context: Record<string, unknown>) {
  console.error('Invoice PDF generation failed', { ...context, error })

  if (error instanceof InvoiceIssuerConfigError) {
    return NextResponse.json(
      {
        error: 'Configuration facture manquante',
        missing: error.missing,
      },
      { status: 500 }
    )
  }

  if (isPdfTimeoutError(error)) {
    return NextResponse.json(
      { error: 'La génération de la facture a expiré. Réessayez.' },
      { status: 504 }
    )
  }

  return NextResponse.json(
    { error: 'Erreur de génération de facture' },
    { status: 500 }
  )
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  const isServiceRequest = isInvoiceServiceRequest(req)

  const session = isServiceRequest ? null : await auth()
  const sessionEmail = session?.user?.email?.trim().toLowerCase() || ''
  const sessionUserId = session?.user?.id || ''

  if (!isServiceRequest && !sessionEmail) {
    return NextResponse.json({ error: 'Non authentifié' }, { status: 401 })
  }

  const { orderId } = await params
  const strapiUrl = process.env.NEXT_PUBLIC_STRAPI_URL
  const token = process.env.STRAPI_API_TOKEN

  if (!strapiUrl || !token) {
    return NextResponse.json(
      { error: 'Configuration serveur manquante' },
      { status: 500 }
    )
  }

  const query = isServiceRequest
    ? `${strapiUrl}/api/orders?filters[documentId][$eq]=${encodeURIComponent(orderId)}&populate=*`
    : `${strapiUrl}/api/orders?filters[documentId][$eq]=${encodeURIComponent(orderId)}&filters[$or][0][customer][id][$eq]=${encodeURIComponent(sessionUserId)}&filters[$or][1][customerEmail][$eqi]=${encodeURIComponent(sessionEmail)}&populate=*`

  const res = await fetch(query, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })

  if (!res.ok) {
    return NextResponse.json({ error: 'Commande introuvable' }, { status: 404 })
  }

  const json = (await res.json()) as { data?: Order[] }
  const order = json.data?.[0]
  if (!order) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 })
  }

  const invoiceNumber = getInvoiceNumber(order)

  try {
    const buffer = await renderInvoicePdfBuffer(orderToPdfData(order))

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="facture-${invoiceNumber}.pdf"`,
      },
    })
  } catch (error) {
    return pdfErrorResponse(error, { orderId: order.documentId })
  }
}

// POST /api/invoice/[orderId]
// Service-to-service: Strapi lifecycle pushes order data directly to avoid a
// circular HTTP round-trip back to Strapi. Returns { filename, content: base64 }.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  if (!isInvoiceServiceRequest(req)) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 401 })
  }

  const { orderId } = await params

  let order: Order
  try {
    const body = (await req.json()) as unknown
    if (!body || typeof body !== 'object') throw new Error('invalid body')
    order = body as Order
  } catch {
    return NextResponse.json(
      { error: 'Corps de requête invalide' },
      { status: 400 }
    )
  }

  if (!order.documentId) {
    return NextResponse.json(
      { error: 'documentId manquant dans le corps' },
      { status: 400 }
    )
  }

  const invoiceNumber = getInvoiceNumber(order)

  try {
    const buffer = await renderInvoicePdfBuffer(orderToPdfData(order))

    return NextResponse.json({
      filename: `facture-${invoiceNumber}.pdf`,
      content: buffer.toString('base64'),
    })
  } catch (error) {
    return pdfErrorResponse(error, { orderId })
  }
}
