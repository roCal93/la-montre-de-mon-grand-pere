import createIntlMiddleware from 'next-intl/middleware'
import { routing } from './src/i18n/routing'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const intlMiddleware = createIntlMiddleware(routing)

function generateNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  // Use btoa + fromCharCode — Buffer is not available in Edge Runtime (middleware)
  return btoa(String.fromCharCode(...bytes))
}

function buildCsp(nonce: string): string {
  const strapiOrigin =
    process.env.NEXT_PUBLIC_STRAPI_URL || 'http://localhost:1337'
  const allowedOriginsEnv =
    process.env.ALLOWED_ORIGINS || process.env.NEXT_PUBLIC_ALLOWED_ORIGINS
  const siteOrigin = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  const isProd = process.env.NODE_ENV === 'production'
  const isVercelPreview = process.env.VERCEL_ENV === 'preview'
  const allowInlineStyles = !isProd || isVercelPreview

  const frameAncestorParts = [`'self'`, strapiOrigin]
  if (allowedOriginsEnv) {
    allowedOriginsEnv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((u) => frameAncestorParts.push(u))
  } else {
    frameAncestorParts.push(siteOrigin)
  }

  const directives = [
    "default-src 'none'",
    // Cloudinary images + Stripe fraud detection pixel
    `img-src 'self' data: https://res.cloudinary.com https://q.stripe.com ${strapiOrigin}`,
    // Cloudinary-hosted media files for watch-file audio/video blocks.
    `media-src 'self' blob: data: https://res.cloudinary.com ${strapiOrigin}`,
    // Nonce replaces 'unsafe-inline'; unsafe-eval only kept in dev for Fast Refresh
    // Stripe.js must load from its CDN for PCI compliance
    `script-src 'self' 'nonce-${nonce}' https://js.stripe.com https://vercel.live${isProd ? '' : " 'unsafe-eval'"}`,
    // Keep strict styles in production, but allow inline styles in dev/preview where
    // Vercel instrumentation may inject runtime styles without a nonce.
    "style-src 'self' 'nonce-" +
      nonce +
      "'" +
      (allowInlineStyles ? " 'unsafe-inline'" : ''),
    // Keep style attributes support for dynamic UI libraries.
    "style-src-attr 'unsafe-inline'",
    // Stripe API calls + Strapi
    `connect-src 'self' ${strapiOrigin} https://api.stripe.com https://r.stripe.com`,
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Stripe 3DS / card element iframes
    `frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://vercel.live`,
    `frame-ancestors ${frameAncestorParts.join(' ')}`,
    'upgrade-insecure-requests',
  ]

  return directives.join('; ')
}

export default async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Stripe CLI often forwards to /webhook in local dev: keep it out of locale/auth middleware.
  if (pathname === '/webhook' || pathname === '/webhook/') {
    return NextResponse.next()
  }

  // Generate a per-request nonce for CSP.
  const nonce = generateNonce()
  const csp = buildCsp(nonce)

  // Next.js reads the nonce from the incoming CSP header when rendering
  // its own scripts. x-nonce is also used by our Server Components.
  req.headers.set('x-nonce', nonce)
  req.headers.set('x-pathname', pathname)
  req.headers.set('Content-Security-Policy', csp)

  // next-intl forwards these request headers along with its locale header.
  // Keep its response intact so rewrites, redirects and cookies are preserved,
  // and do not duplicate Next.js's internal middleware override headers.
  const response = intlMiddleware(req)
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  // Match all request paths except for Next.js internals, API routes, and static files
  matcher: ['/((?!api|webhook|_next|_vercel|.*\\..*).*)'],
}
