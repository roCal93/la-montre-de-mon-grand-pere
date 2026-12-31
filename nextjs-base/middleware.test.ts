import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import middleware from './middleware'

const origin = 'https://atelier.example.test'

function expectForwardedCsp(response: Response, pathname: string, locale: string) {
  const policy = response.headers.get('Content-Security-Policy')
  const nonce = response.headers.get('x-middleware-request-x-nonce')

  expect(nonce).toBeTruthy()
  expect(policy).toContain(`'nonce-${nonce}'`)
  expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(policy)
  expect(response.headers.get('x-middleware-request-x-pathname')).toBe(pathname)
  expect(response.headers.get('x-middleware-request-x-next-intl-locale')).toBe(locale)

  const overrides = response.headers.get('x-middleware-override-headers')?.split(',') ?? []
  for (const header of ['x-nonce', 'content-security-policy', 'x-pathname', 'x-next-intl-locale']) {
    expect(overrides.filter((value) => value === header)).toHaveLength(1)
  }

  const scriptPolicy = policy?.split(';').find((directive) => directive.trim().startsWith('script-src '))
  expect(scriptPolicy).not.toContain("'unsafe-inline'")

  return nonce
}

describe('CSP and internationalized middleware', () => {
  it('forwards a fresh nonce and identical CSP to Next.js and the browser', async () => {
    const first = await middleware(
      new NextRequest(`${origin}/fr`, {
        headers: {
          'x-nonce': 'untrusted-nonce',
          'Content-Security-Policy': "script-src 'unsafe-inline'",
          'x-pathname': '/untrusted',
        },
      })
    )
    const second = await middleware(new NextRequest(`${origin}/fr`))

    const firstNonce = expectForwardedCsp(first, '/fr', 'fr')
    const secondNonce = expectForwardedCsp(second, '/fr', 'fr')

    expect(firstNonce).not.toBe('untrusted-nonce')
    expect(secondNonce).not.toBe(firstNonce)
  })

  it('preserves the localized rewrite and request headers', async () => {
    const response = await middleware(new NextRequest(`${origin}/en/shop?sort=price`))

    expect(response.headers.get('x-middleware-rewrite')).toBe(
      `${origin}/en/boutique?sort=price`
    )
    expectForwardedCsp(response, '/en/shop', 'en')
  })

  it('preserves the locale redirect', async () => {
    const response = await middleware(
      new NextRequest(`${origin}/`, {
        headers: { 'accept-language': 'fr' },
      })
    )

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe(`${origin}/fr`)
    expect(response.headers.get('Content-Security-Policy')).toContain("'nonce-")
  })

  it('keeps the Stripe webhook outside locale and CSP middleware', async () => {
    const response = await middleware(new NextRequest(`${origin}/webhook`))

    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(response.headers.get('Content-Security-Policy')).toBeNull()
  })
})
