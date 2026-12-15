import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { isAdminUser } from '@/lib/is-admin-user'
import {
  InvoiceIssuerConfigError,
  isInvoiceServiceRequest,
  isPdfTimeoutError,
  renderInvoicePdfBuffer,
} from '@/lib/invoice-pdf'
import {
  customInvoiceToPdfData,
  getCustomInvoiceNumber,
  type CustomInvoice,
} from '@/lib/custom-invoice'

export const runtime = 'nodejs'

function pdfErrorResponse(error: unknown, context: Record<string, unknown>) {
  console.error('Custom invoice PDF generation failed', { ...context, error })

  if (error instanceof InvoiceIssuerConfigError) {
    return NextResponse.json(
      { error: 'Configuration facture manquante', missing: error.missing },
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

const POPULATE_QUERY = [
  'populate[lineItems]=true',
  'populate[customer][fields][0]=email',
  'populate[watchFile][fields][0]=reference',
  'populate[watchFile][fields][1]=marque',
  'populate[watchFile][fields][2]=modele',
].join('&')

// GET /api/invoice/custom/[invoiceId]
// Customer download (own invoices only, drafts excluded), admin, or service token.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ invoiceId: string }> }
) {
  const isServiceRequest = isInvoiceServiceRequest(req)

  let viewerEmail = ''
  let viewerId: number | null = null
  let isAdmin = false

  if (!isServiceRequest) {
    const strapiUser = await getCurrentStrapiUser()
    if (strapiUser) {
      viewerEmail = strapiUser.email.trim().toLowerCase()
      viewerId = strapiUser.id
      isAdmin = isAdminUser(strapiUser)
    } else {
      const session = await auth()
      viewerEmail = session?.user?.email?.trim().toLowerCase() || ''
    }

    if (!viewerEmail) {
      return NextResponse.json({ error: 'Non authentifié' }, { status: 401 })
    }
  }

  const { invoiceId } = await params
  const strapiUrl = process.env.NEXT_PUBLIC_STRAPI_URL
  const token = process.env.STRAPI_API_TOKEN

  if (!strapiUrl || !token) {
    return NextResponse.json(
      { error: 'Configuration serveur manquante' },
      { status: 500 }
    )
  }

  const filters = [`filters[documentId][$eq]=${encodeURIComponent(invoiceId)}`]
  if (!isServiceRequest && !isAdmin) {
    filters.push('filters[invoice_status][$ne]=brouillon')
    filters.push(
      `filters[$or][0][customerEmail][$eqi]=${encodeURIComponent(viewerEmail)}`
    )
    filters.push(
      `filters[$or][1][customer][email][$eqi]=${encodeURIComponent(viewerEmail)}`
    )
    if (viewerId !== null) {
      filters.push(`filters[$or][2][customer][id][$eq]=${viewerId}`)
    }
  }

  const query = `${strapiUrl}/api/invoices?${filters.join('&')}&${POPULATE_QUERY}`

  const res = await fetch(query, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })

  if (!res.ok) {
    return NextResponse.json({ error: 'Facture introuvable' }, { status: 404 })
  }

  const json = (await res.json()) as { data?: CustomInvoice[] }
  const invoice = json.data?.[0]
  if (!invoice) {
    return NextResponse.json({ error: 'Accès refusé' }, { status: 403 })
  }

  const invoiceNumber = getCustomInvoiceNumber(invoice)

  try {
    const buffer = await renderInvoicePdfBuffer(customInvoiceToPdfData(invoice))

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="facture-${invoiceNumber}.pdf"`,
      },
    })
  } catch (error) {
    return pdfErrorResponse(error, { invoiceId: invoice.documentId })
  }
}

// POST /api/invoice/custom/[invoiceId]
// Service-to-service: the Strapi invoice lifecycle pushes the invoice data and
// receives { filename, content: base64 } to store/e-mail the PDF.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ invoiceId: string }> }
) {
  if (!isInvoiceServiceRequest(req)) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 401 })
  }

  const { invoiceId } = await params

  let invoice: CustomInvoice
  try {
    const body = (await req.json()) as unknown
    if (!body || typeof body !== 'object') throw new Error('invalid body')
    invoice = body as CustomInvoice
  } catch {
    return NextResponse.json(
      { error: 'Corps de requête invalide' },
      { status: 400 }
    )
  }

  if (!invoice.documentId) {
    return NextResponse.json(
      { error: 'documentId manquant dans le corps' },
      { status: 400 }
    )
  }

  const invoiceNumber = getCustomInvoiceNumber(invoice)

  try {
    const buffer = await renderInvoicePdfBuffer(customInvoiceToPdfData(invoice))

    return NextResponse.json({
      filename: `facture-${invoiceNumber}.pdf`,
      content: buffer.toString('base64'),
    })
  } catch (error) {
    return pdfErrorResponse(error, { invoiceId })
  }
}
