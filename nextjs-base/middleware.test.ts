import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, type NextResponse } from 'next/server'
import middleware from './middleware'

function expectForwardedCsp(response: NextResponse, pathname: string) {
  const csp = response.headers.get('content-security-policy')
  const nonce = response.headers.get('x-middleware-request-x-nonce')

  expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
  expect(csp).toContain(`'nonce-${nonce}'`)
  expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(
    csp
  )
  expect(response.headers.get('x-middleware-request-x-pathname')).toBe(pathname)

  // Next.js only forwards headers listed in its request-header overrides.
  const overrides = response.headers
    .get('x-middleware-override-headers')
    ?.split(',')
  expect(overrides).toEqual(
    expect.arrayContaining(['content-security-policy', 'x-nonce', 'x-pathname'])
  )

  const scriptSrc = csp?.split('; ').find((directive) =>
    directive.startsWith('script-src ')
  )
  expect(scriptSrc).toContain(`'nonce-${nonce}'`)
  expect(scriptSrc).not.toContain("'unsafe-inline'")
  expect(scriptSrc).not.toContain("'unsafe-eval'")

  return nonce
}

describe('CSP middleware', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('VERCEL_ENV', 'production')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('forwards the browser CSP and a fresh nonce to the French page', async () => {
    const response = await middleware(
      new NextRequest('https://example.test/fr', {
        headers: {
          'x-nonce': 'untrusted',
          'content-security-policy': "script-src 'unsafe-inline'",
          'accept-language': 'en',
        },
      })
    )

    expect(response.status).toBe(200)
    const nonce = expectForwardedCsp(response, '/fr')
    expect(nonce).not.toBe('untrusted')
    expect(response.headers.get('x-middleware-request-x-next-intl-locale')).toBe(
      'fr'
    )

    const nextResponse = await middleware(
      new NextRequest('https://example.test/fr')
    )
    expect(expectForwardedCsp(nextResponse, '/fr')).not.toBe(nonce)
  })

  it('preserves locale rewrites and forwards the same CSP on the English shop', async () => {
    const response = await middleware(
      new NextRequest('https://example.test/en/shop')
    )

    const rewrite = response.headers.get('x-middleware-rewrite')
    expect(rewrite).not.toBeNull()
    expect(new URL(rewrite ?? '').pathname).toBe('/en/boutique')
    expect(response.headers.get('x-middleware-request-x-next-intl-locale')).toBe(
      'en'
    )
    expectForwardedCsp(response, '/en/shop')
  })

  it('preserves the next-intl redirect for an unprefixed page', async () => {
    const response = await middleware(
      new NextRequest('https://example.test/', {
        headers: { 'accept-language': 'fr' },
      })
    )

    expect([301, 302, 307, 308]).toContain(response.status)
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/fr')
    expect(response.headers.get('content-security-policy')).toContain("'nonce-")
  })

  it('keeps the Stripe webhook outside locale and CSP middleware', async () => {
    const response = await middleware(
      new NextRequest('https://example.test/webhook', { method: 'POST' })
    )

    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('content-security-policy')).toBeNull()
  })
})
