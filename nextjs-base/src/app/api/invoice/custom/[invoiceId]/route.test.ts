import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { authMock, getCurrentStrapiUserMock, renderToBufferMock } = vi.hoisted(
  () => ({
    authMock: vi.fn(),
    getCurrentStrapiUserMock: vi.fn(),
    renderToBufferMock: vi.fn(),
  })
)

vi.mock('@/auth', () => ({
  auth: authMock,
}))

vi.mock('@/lib/strapi-session-cookie', () => ({
  getCurrentStrapiUser: getCurrentStrapiUserMock,
}))

vi.mock('@/lib/currency', () => ({
  formatPrice: (value: number, currency = 'EUR') => `${value} ${currency}`,
}))

vi.mock('@react-pdf/renderer', () => ({
  Document: 'Document',
  Page: 'Page',
  Text: 'Text',
  View: 'View',
  Image: 'Image',
  StyleSheet: { create: (v: unknown) => v },
  renderToBuffer: renderToBufferMock,
}))

import { GET, POST } from './route'

function collectPdfText(node: unknown): string[] {
  if (node == null || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number')
    return [String(node)]
  if (Array.isArray(node)) return node.flatMap((child) => collectPdfText(child))
  if (typeof node === 'object') {
    return collectPdfText(
      (node as { props?: { children?: unknown } }).props?.children
    )
  }
  return []
}

function renderDocumentOnBuffer() {
  let renderedDocument: unknown
  renderToBufferMock.mockImplementation(async (pdfDocument: unknown) => {
    renderedDocument = (
      pdfDocument as { type: (props: unknown) => unknown; props: unknown }
    ).type((pdfDocument as { props: unknown }).props)
    return new Uint8Array([1, 2, 3])
  })
  return () => renderedDocument
}

const sampleInvoice = {
  documentId: 'inv_abcdef12',
  invoiceNumber: 'FAC-2026-0007',
  invoiceDate: '2026-05-02',
  invoice_status: 'emise',
  createdAt: '2026-05-02T09:00:00.000Z',
  customerName: 'Jeanne Martin',
  customerEmail: 'jeanne@example.com',
  customerPhone: '06 00 00 00 00',
  customerAddress: '4 rue des Horlogers\n25000 Besançon',
  watchFile: { reference: 'DM-2026-003', marque: 'Lip', modele: 'Himalaya' },
  lineItems: [
    {
      label: 'Révision complète du mouvement',
      description: 'Démontage, nettoyage, huilage',
      quantity: 1,
      unitPrice: 250,
      total: 250,
    },
    { label: 'Remplacement du verre', quantity: 1, unitPrice: 50, total: 50 },
  ],
  discountType: 'pourcentage',
  discountValue: 10,
  discountLabel: 'Fidélité',
  subtotal: 300,
  discountAmount: 30,
  total: 270,
  paymentMethod: 'Virement bancaire',
  notes: 'Garantie atelier 12 mois.',
}

describe('GET /api/invoice/custom/[invoiceId]', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_STRAPI_URL = 'http://strapi.test'
    process.env.STRAPI_API_TOKEN = 'token'
    process.env.INVOICE_SERVICE_TOKEN = 'service-secret'
    process.env.COMPANY_ADDRESS = '12 rue des Tests\n75000 Paris'
    process.env.COMPANY_SIRET = '12345678900012'
    delete process.env.ADMIN_EMAIL
    delete process.env.ADMIN_USER_IDS
    authMock.mockReset()
    getCurrentStrapiUserMock.mockReset()
    getCurrentStrapiUserMock.mockResolvedValue(null)
    renderToBufferMock.mockReset()
    renderToBufferMock.mockResolvedValue(new Uint8Array([1, 2, 3]))
    vi.restoreAllMocks()
  })

  it('returns 401 when nobody is authenticated', async () => {
    authMock.mockResolvedValue(null)

    const res = await GET(new NextRequest('http://localhost/'), {
      params: Promise.resolve({ invoiceId: 'inv_1' }),
    })

    expect(res.status).toBe(401)
  })

  it('scopes the Strapi query to the customer and excludes drafts', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 42,
      email: 'Jeanne@example.com',
      username: 'jeanne',
    })
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), { status: 200 })
    )

    const res = await GET(new NextRequest('http://localhost/'), {
      params: Promise.resolve({ invoiceId: 'inv_2' }),
    })

    expect(res.status).toBe(403)
    const [url] = (global.fetch as unknown as { mock: { calls: string[][] } })
      .mock.calls[0]
    expect(url).toContain('filters[invoice_status][$ne]=brouillon')
    expect(url).toContain(
      'filters[$or][0][customerEmail][$eqi]=jeanne%40example.com'
    )
    expect(url).toContain('filters[$or][2][customer][id][$eq]=42')
  })

  it('does not scope the query for an admin user', async () => {
    process.env.ADMIN_EMAIL = 'admin@example.com'
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 1,
      email: 'admin@example.com',
      username: 'admin',
    })
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), { status: 200 })
    )

    await GET(new NextRequest('http://localhost/'), {
      params: Promise.resolve({ invoiceId: 'inv_3' }),
    })

    const [url] = (global.fetch as unknown as { mock: { calls: string[][] } })
      .mock.calls[0]
    expect(url).not.toContain('filters[$or]')
    expect(url).not.toContain('brouillon')
  })

  it('renders the invoice with discount, notes and watch-file reference', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 42,
      email: 'jeanne@example.com',
      username: 'jeanne',
    })
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [sampleInvoice] }), { status: 200 })
    )
    const getRendered = renderDocumentOnBuffer()

    const res = await GET(new NextRequest('http://localhost/'), {
      params: Promise.resolve({ invoiceId: 'inv_abcdef12' }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/pdf')
    expect(res.headers.get('Content-Disposition')).toBe(
      'attachment; filename="facture-FAC-2026-0007.pdf"'
    )

    const pdfText = collectPdfText(getRendered()).join(' ')
    expect(pdfText).toContain('N° FAC-2026-0007')
    expect(pdfText).toContain('Émise le 2 mai 2026')
    expect(pdfText).toContain('Dossier montre : DM-2026-003 – Lip Himalaya')
    expect(pdfText).toContain('Jeanne Martin')
    expect(pdfText).toContain('4 rue des Horlogers')
    expect(pdfText).toContain('25000 Besançon')
    expect(pdfText).toContain('Révision complète du mouvement')
    expect(pdfText).toContain('Démontage, nettoyage, huilage')
    expect(pdfText).toContain('Remise (Fidélité)')
    expect(pdfText).toContain('- 30 EUR')
    expect(pdfText).toContain('270 EUR')
    expect(pdfText).toContain('Garantie atelier 12 mois.')
    expect(pdfText).toContain('Paiement : Virement bancaire')
    expect(pdfText).toContain('Statut : En attente de règlement')
    expect(pdfText).not.toContain('Stripe')
  })

  it('renders datetimes in the business time zone (Europe/Paris)', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 42,
      email: 'jeanne@example.com',
      username: 'jeanne',
    })
    // 14/12/2026 00:00 Paris, stored by Strapi as UTC the day before.
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ ...sampleInvoice, paidAt: '2026-12-13T23:00:00.000Z' }],
        }),
        { status: 200 }
      )
    )
    const getRendered = renderDocumentOnBuffer()

    await GET(new NextRequest('http://localhost/'), {
      params: Promise.resolve({ invoiceId: 'inv_abcdef12' }),
    })

    const pdfText = collectPdfText(getRendered()).join(' ')
    expect(pdfText).toContain('Date de règlement : 14 décembre 2026')
  })

  it('formats every amount in the invoice currency', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 42,
      email: 'jeanne@example.com',
      username: 'jeanne',
    })
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ data: [{ ...sampleInvoice, currency: 'chf' }] }),
        { status: 200 }
      )
    )
    const getRendered = renderDocumentOnBuffer()

    await GET(new NextRequest('http://localhost/'), {
      params: Promise.resolve({ invoiceId: 'inv_abcdef12' }),
    })

    const pdfText = collectPdfText(getRendered()).join(' ')
    expect(pdfText).toContain('250 CHF')
    expect(pdfText).toContain('300 CHF')
    expect(pdfText).toContain('- 30 CHF')
    expect(pdfText).toContain('270 CHF')
    expect(pdfText).not.toContain('EUR')
  })
})

describe('POST /api/invoice/custom/[invoiceId]', () => {
  beforeEach(() => {
    process.env.INVOICE_SERVICE_TOKEN = 'service-secret'
    process.env.COMPANY_ADDRESS = '12 rue des Tests\n75000 Paris'
    process.env.COMPANY_SIRET = '12345678900012'
    renderToBufferMock.mockReset()
    renderToBufferMock.mockResolvedValue(Buffer.from('pdf'))
  })

  it('rejects requests without the service token', async () => {
    const res = await POST(
      new NextRequest('http://localhost/', {
        method: 'POST',
        body: JSON.stringify(sampleInvoice),
      }),
      { params: Promise.resolve({ invoiceId: 'inv_abcdef12' }) }
    )

    expect(res.status).toBe(401)
  })

  it('returns the PDF as base64 for the Strapi lifecycle', async () => {
    const res = await POST(
      new NextRequest('http://localhost/', {
        method: 'POST',
        headers: { authorization: 'Bearer service-secret' },
        body: JSON.stringify(sampleInvoice),
      }),
      { params: Promise.resolve({ invoiceId: 'inv_abcdef12' }) }
    )

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      filename: 'facture-FAC-2026-0007.pdf',
      content: Buffer.from('pdf').toString('base64'),
    })
  })
})
