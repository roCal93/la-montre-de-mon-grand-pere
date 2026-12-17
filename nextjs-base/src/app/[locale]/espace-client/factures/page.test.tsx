import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const { getCurrentStrapiUserMock, redirectMock } = vi.hoisted(() => ({
  getCurrentStrapiUserMock: vi.fn(),
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
}))

vi.mock('@/lib/strapi-session-cookie', () => ({
  getCurrentStrapiUser: getCurrentStrapiUserMock,
}))

vi.mock('next/navigation', () => ({
  redirect: redirectMock,
}))

vi.mock('@/lib/currency', () => ({
  formatPrice: (value: number) => `${value} EUR`,
}))

import FacturesPage from './page'

describe('FacturesPage', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_STRAPI_URL = 'http://strapi.test'
    process.env.STRAPI_API_TOKEN = 'token'
    getCurrentStrapiUserMock.mockReset()
    redirectMock.mockClear()
    vi.stubGlobal('fetch', vi.fn())
  })

  it('redirects unauthenticated users to login', async () => {
    getCurrentStrapiUserMock.mockResolvedValue(null)

    await expect(
      FacturesPage({ params: Promise.resolve({ locale: 'fr' }) })
    ).rejects.toThrow('REDIRECT:/fr/espace-client/connexion')
  })

  it('lists service and online-order invoices with their PDF links', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 7,
      email: 'client@example.com',
    })
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                documentId: 'inv_1',
                createdAt: '2026-12-01T10:00:00.000Z',
                invoice_status: 'payee',
                total: 250,
                currency: 'eur',
                lineItems: [{ label: 'Révision', quantity: 1 }],
              },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                documentId: 'ord_12345678',
                createdAt: '2026-12-02T10:00:00.000Z',
                total: 1200,
                currency: 'eur',
                lineItems: [{ productName: 'Montre ancienne' }],
              },
            ],
          }),
          { status: 200 }
        )
      )

    const markup = renderToStaticMarkup(
      await FacturesPage({ params: Promise.resolve({ locale: 'fr' }) })
    )

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('filters[$or][0][customer][id][$eq]=7'),
      expect.objectContaining({ cache: 'no-store' })
    )
    expect(markup).toContain('Révision')
    expect(markup).toContain('Montre ancienne')
    expect(markup).toContain('href="/api/invoice/custom/inv_1"')
    expect(markup).toContain('href="/api/invoice/ord_12345678"')
  })
})
