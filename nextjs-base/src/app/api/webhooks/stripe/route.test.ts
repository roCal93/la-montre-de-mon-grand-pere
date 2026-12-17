import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const {
  revalidatePathMock,
  revalidateTagMock,
  validateStripeWebhookSignatureMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  revalidateTagMock: vi.fn(),
  validateStripeWebhookSignatureMock: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: revalidatePathMock,
  revalidateTag: revalidateTagMock,
}))

vi.mock('@/lib/webhook-validation', () => ({
  validateStripeWebhookSignature: validateStripeWebhookSignatureMock,
}))

import { POST } from './route'

describe('POST /api/webhooks/stripe', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_STRAPI_URL = 'http://strapi.test'
    process.env.STRAPI_WRITE_API_TOKEN = 'write-token'
    delete process.env.STRAPI_WEBHOOK_ERROR_COLLECTION
    vi.restoreAllMocks()
    revalidatePathMock.mockReset()
    revalidateTagMock.mockReset()
    validateStripeWebhookSignatureMock.mockReset()
  })

  it('returns 400 when stripe-signature header is missing', async () => {
    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      body: JSON.stringify({}),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('returns 400 when signature validation fails', async () => {
    validateStripeWebhookSignatureMock.mockImplementation(() => {
      throw new Error('invalid signature')
    })

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_bad',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_bad' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(revalidatePathMock).not.toHaveBeenCalled()
    expect(revalidateTagMock).not.toHaveBeenCalled()
  })

  it('returns 200 for unhandled event types', async () => {
    validateStripeWebhookSignatureMock.mockReturnValue({
      id: 'evt_123',
      type: 'customer.created',
      data: { object: {} },
    })

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_123' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(revalidatePathMock).not.toHaveBeenCalled()
    expect(revalidateTagMock).not.toHaveBeenCalled()
  })

  it('is idempotent when Stripe redelivers an event for an existing order', async () => {
    validateStripeWebhookSignatureMock.mockReturnValue({
      id: 'evt_duplicate',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_dup',
          payment_status: 'paid',
          metadata: {
            locale: 'fr',
            cartItems: JSON.stringify([]),
          },
        },
      },
    })

    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ documentId: 'order_existing_1' }],
        }),
        { status: 200 }
      )
    )

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_duplicate' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(revalidatePathMock).not.toHaveBeenCalled()
    expect(revalidateTagMock).not.toHaveBeenCalled()
  })

  it('is idempotent when order already exists for a paid checkout session', async () => {
    validateStripeWebhookSignatureMock.mockReturnValue({
      id: 'evt_paid_duplicate',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_123',
          payment_status: 'paid',
          metadata: {
            locale: 'fr',
            cartItems: JSON.stringify([
              { id: 1, documentId: 'prod_1', slug: 'montre-test', quantity: 1 },
            ]),
          },
        },
      },
    })

    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ documentId: 'order_existing_1' }],
        }),
        { status: 200 }
      )
    )

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_paid_duplicate' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/orders'),
      expect.objectContaining({ cache: 'no-store' })
    )
    expect(revalidatePathMock).not.toHaveBeenCalled()
    expect(revalidateTagMock).not.toHaveBeenCalled()
  })

  it('persists processing errors to Strapi and returns 500', async () => {
    process.env.STRAPI_WEBHOOK_ERROR_COLLECTION = 'webhook-errors'

    validateStripeWebhookSignatureMock.mockReturnValue({
      id: 'evt_processing_error',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_fail',
          payment_status: 'paid',
          shipping_cost: { amount_total: 0 },
          customer_details: { email: 'a@b.com', name: 'Test User' },
          metadata: {
            locale: 'fr',
            cartItems: JSON.stringify([
              {
                id: 1,
                name: 'Montre',
                slug: 'montre',
                price: 100,
                quantity: 1,
              },
            ]),
          },
        },
      },
    })

    const fetchSpy = vi
      .spyOn(global, 'fetch')
      // Pre-check for existing order: none found.
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), { status: 200 })
      )
      // Order creation fails -> should enter catch.
      .mockResolvedValueOnce(new Response('boom', { status: 500 }))
      // Error persistence should be attempted.
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { id: 1 } }), { status: 200 })
      )

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_processing_error' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(500)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(fetchSpy).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('/api/webhook-errors'),
      expect.objectContaining({ method: 'POST' })
    )
  })

  it('links the order to the authenticated checkout account', async () => {
    validateStripeWebhookSignatureMock.mockReturnValue({
      id: 'evt_paid_order',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_account',
          payment_status: 'paid',
          shipping_cost: { amount_total: 0 },
          customer_details: {
            email: 'different-email@example.com',
            name: 'Test User',
          },
          metadata: {
            customerId: '42',
            locale: 'fr',
            cartItems: JSON.stringify([
              {
                id: 1,
                documentId: 'prod_1',
                name: 'Montre',
                slug: 'montre',
                price: 100,
                quantity: 1,
              },
            ]),
          },
        },
      },
    })

    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(
      async (input, init) => {
        const url = String(input)
        if (url.includes('/api/orders?')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 })
        }
        if (url.endsWith('/api/orders') && init?.method === 'POST') {
          const payload = JSON.parse(String(init.body))
          expect(payload.data.customer).toBe(42)
          return new Response(JSON.stringify({ data: { documentId: 'order_1' } }), {
            status: 201,
          })
        }
        return new Response('{}', { status: 200 })
      }
    )

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_paid_order' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://strapi.test/api/products/prod_1',
      expect.objectContaining({ method: 'PUT' })
    )
  })

  it('allows Stripe to retry after an order creation failure', async () => {
    process.env.STRAPI_WEBHOOK_ERROR_COLLECTION = 'webhook-errors'
    validateStripeWebhookSignatureMock.mockReturnValue({
      id: 'evt_retry',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_retry',
          payment_status: 'paid',
          customer_details: { email: 'client@example.com', name: 'Client' },
          metadata: {
            locale: 'fr',
            cartItems: JSON.stringify([
              {
                id: 1,
                documentId: 'prod_1',
                name: 'Montre',
                slug: 'montre',
                price: 100,
                quantity: 1,
              },
            ]),
          },
        },
      },
    })

    const fetchSpy = vi.spyOn(global, 'fetch')
    fetchSpy.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/api/orders?')) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 })
      }
      if (url.endsWith('/api/orders') && init?.method === 'POST') {
        const attempts = fetchSpy.mock.calls.filter(
          ([calledUrl, calledInit]) =>
            String(calledUrl).endsWith('/api/orders') &&
            calledInit?.method === 'POST'
        ).length
        return attempts === 1
          ? new Response('temporary failure', { status: 500 })
          : new Response(JSON.stringify({ data: { documentId: 'order_1' } }), {
              status: 201,
            })
      }
      return new Response('{}', { status: 200 })
    })

    const req = new NextRequest('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: {
        'stripe-signature': 'sig_ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'evt_retry' }),
    })

    const failedResponse = await POST(req)
    expect(failedResponse.status).toBe(500)

    const retryRequest = new NextRequest(
      'http://localhost:3000/api/webhooks/stripe',
      {
        method: 'POST',
        headers: {
          'stripe-signature': 'sig_ok',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ id: 'evt_retry' }),
      }
    )
    const retryResponse = await POST(retryRequest)

    expect(retryResponse.status).toBe(200)
    expect(
      fetchSpy.mock.calls.filter(
        ([url, init]) =>
          String(url).endsWith('/api/orders') && init?.method === 'POST'
      )
    ).toHaveLength(2)
  })
})
