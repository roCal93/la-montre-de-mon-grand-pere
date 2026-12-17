import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactNode } from 'react'

const { getCurrentStrapiUserMock, notFoundMock, redirectMock } = vi.hoisted(
  () => ({
    getCurrentStrapiUserMock: vi.fn(),
    notFoundMock: vi.fn(() => {
      throw new Error('NOT_FOUND')
    }),
    redirectMock: vi.fn((url: string) => {
      throw new Error(`REDIRECT:${url}`)
    }),
  })
)

vi.mock('@/lib/strapi-session-cookie', () => ({
  getCurrentStrapiUser: getCurrentStrapiUserMock,
}))

vi.mock('@/lib/currency', () => ({
  formatPrice: (value: number) => `${value} EUR`,
}))

vi.mock('next/navigation', () => ({
  notFound: notFoundMock,
  redirect: redirectMock,
}))

vi.mock('@/lib/strapi', () => ({
  cleanImageUrl: (url: string | undefined) => url,
}))

import CommandeDetailPage from './page'

function findAnchor(
  node: ReactNode,
  expectedHref: string
): { href?: string; target?: string; rel?: string } | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const anchor = findAnchor(child, expectedHref)
      if (anchor) return anchor
    }
    return null
  }

  if (
    !isValidElement<{
      href?: string
      target?: string
      rel?: string
      children?: ReactNode
    }>(node)
  ) {
    return null
  }

  if (node.type === 'a' && node.props.href === expectedHref) {
    return node.props
  }

  return findAnchor(node.props.children, expectedHref)
}

describe('CommandeDetailPage security', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_STRAPI_URL = 'http://strapi.test'
    process.env.STRAPI_API_TOKEN = 'token'
    getCurrentStrapiUserMock.mockReset()
    notFoundMock.mockClear()
    redirectMock.mockClear()
    vi.restoreAllMocks()
  })

  it('redirects to login when user is not authenticated', async () => {
    getCurrentStrapiUserMock.mockResolvedValue(null)

    await expect(
      CommandeDetailPage({
        params: Promise.resolve({ locale: 'fr', id: 'doc_1' }),
      })
    ).rejects.toThrow('REDIRECT:/fr/espace-client/connexion')
  })

  it('calls notFound when order is not owned by authenticated user', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 1,
      email: 'owner@example.com',
      username: 'owner',
    })
    vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), { status: 200 })
    )

    await expect(
      CommandeDetailPage({
        params: Promise.resolve({ locale: 'fr', id: 'doc_2' }),
      })
    ).rejects.toThrow('NOT_FOUND')

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining(
        'filters[$or][1][customerEmail][$eqi]=owner%40example.com'
      ),
      expect.any(Object)
    )
  })

  it('loads the order details for the authenticated owner', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 1,
      email: 'owner@example.com',
      username: 'owner',
    })

    const fetchMock = vi.spyOn(global, 'fetch')
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                documentId: 'doc_1',
                status: 'paid',
                createdAt: '2026-04-23T10:00:00.000Z',
                customerEmail: 'owner@example.com',
                customerName: 'Owner',
                lineItems: [
                  {
                    id: 1,
                    productName: 'Omega',
                    productSlug: 'omega',
                    quantity: 1,
                    unitPrice: 1200,
                    total: 1200,
                  },
                ],
                shippingAddress: {
                  firstName: 'Jean',
                  lastName: 'Dupont',
                  address1: '1 rue de Paris',
                  city: 'Paris',
                  postalCode: '75001',
                  country: 'France',
                },
                subtotal: 1200,
                shippingCost: 0,
                total: 1200,
                currency: 'EUR',
                trackingNumber: 'ZX123456789FR',
                trackingUrl: 'https://track.example.com/ZX123456789FR',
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
                slug: 'omega',
                images: [{ url: '/uploads/omega.jpg' }],
              },
            ],
          }),
          { status: 200 }
        )
      )

    const result = await CommandeDetailPage({
      params: Promise.resolve({ locale: 'fr', id: 'doc_1' }),
    })

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('filters[documentId][$eq]=doc_1'),
      expect.objectContaining({ cache: 'no-store' })
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/api/products?filters[slug][$in][0]=omega'),
      expect.objectContaining({ cache: 'no-store' })
    )
    expect(notFoundMock).not.toHaveBeenCalled()
    expect(redirectMock).not.toHaveBeenCalled()
    expect(findAnchor(result, 'https://track.example.com/ZX123456789FR')).toMatchObject({
      href: 'https://track.example.com/ZX123456789FR',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
  })
})
