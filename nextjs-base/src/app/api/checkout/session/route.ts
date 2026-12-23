import { NextRequest, NextResponse } from 'next/server'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { getStripe } from '@/lib/stripe'
import { toCents } from '@/lib/currency'
import type { CartItem } from '@/types/cart'
import { enforceAuthenticatedMutationOrigin } from '@/lib/public-api-security'

interface StrapiProductPrice {
  documentId: string
  price: number
  name: string
  active: boolean
}

const DEFAULT_CGV_VERSION =
  process.env.CGV_VERSION?.trim() || 'site-cgv-current'

/**
 * Fetch the authoritative prices from Strapi for the given documentIds.
 * This prevents clients from sending manipulated prices.
 */
async function fetchProductPricesFromStrapi(
  documentIds: string[]
): Promise<Map<string, StrapiProductPrice>> {
  const strapiUrl = process.env.NEXT_PUBLIC_STRAPI_URL
  const token = process.env.STRAPI_API_TOKEN
  if (!strapiUrl || !token || documentIds.length === 0) {
    return new Map()
  }

  const url = new URL(`${strapiUrl}/api/products`)
  documentIds.forEach((id, i) => {
    url.searchParams.set(`filters[documentId][$in][${i}]`, id)
  })
  url.searchParams.set('fields[0]', 'documentId')
  url.searchParams.set('fields[1]', 'price')
  url.searchParams.set('fields[2]', 'name')
  url.searchParams.set('fields[3]', 'active')
  url.searchParams.set('pagination[pageSize]', String(documentIds.length))

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })
  if (!res.ok) return new Map()

  const json = (await res.json()) as {
    data?: StrapiProductPrice[]
  }
  const map = new Map<string, StrapiProductPrice>()
  for (const product of json.data ?? []) {
    map.set(product.documentId, product)
  }
  return map
}

/** Strip HTML tags to get plain text (Stripe doesn't accept HTML in description) */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Return only publicly accessible image URLs (Stripe can't reach localhost) */
function toPublicImageUrl(url: string | null | undefined): string[] {
  if (!url) return []
  if (url.startsWith('http://localhost') || url.startsWith('http://127.'))
    return []
  return [url]
}

export async function POST(request: NextRequest) {
  if (process.env.VERCEL_ENV === 'preview') {
    return NextResponse.json({ error: 'Paiements désactivés en prévisualisation' }, { status: 403 })
  }
  try {
    const originError = enforceAuthenticatedMutationOrigin(request)
    if (originError) return originError

    const strapiUser = await getCurrentStrapiUser()
    if (!strapiUser) {
      return NextResponse.json({ error: 'Non authentifié' }, { status: 401 })
    }

    const body = await request.json()
    const {
      items,
      locale = 'fr',
      cgvAccepted,
    } = body as {
      items: CartItem[]
      locale?: string
      cgvAccepted?: boolean
    }

    if (!items || items.length === 0) {
      return NextResponse.json({ error: 'Cart is empty' }, { status: 400 })
    }

    if (cgvAccepted !== true) {
      return NextResponse.json(
        { error: 'CGV acceptance is required' },
        { status: 400 }
      )
    }

    // Watches are unique pieces: keep at most one line per product and force quantity to 1.
    const uniqueItems = Array.from(
      new Map(items.map((item) => [item.id, item])).values()
    ).map((item) => ({ ...item, quantity: 1 }))

    // Re-fetch authoritative prices from Strapi — never trust client-provided prices.
    const documentIds = uniqueItems
      .map((i) => i.documentId)
      .filter((id): id is string => Boolean(id))
    const strapiPrices = await fetchProductPricesFromStrapi(documentIds)

    if (strapiPrices.size === 0) {
      return NextResponse.json(
        { error: 'Impossible de vérifier les prix des produits' },
        { status: 502 }
      )
    }

    // Reject if any item is not found in Strapi or is no longer active
    for (const item of uniqueItems) {
      const strapiProduct = strapiPrices.get(item.documentId)
      if (!strapiProduct) {
        return NextResponse.json(
          { error: `Produit introuvable : ${item.name}` },
          { status: 400 }
        )
      }
      if (!strapiProduct.active) {
        return NextResponse.json(
          { error: `Ce produit n'est plus disponible : ${item.name}` },
          { status: 400 }
        )
      }
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
    if (!siteUrl) {
      return NextResponse.json(
        { error: 'NEXT_PUBLIC_SITE_URL is not configured' },
        { status: 500 }
      )
    }

    const lineItems = uniqueItems.map((item) => {
      // Use the server-side price from Strapi, never the client-supplied one
      const verifiedPrice = strapiPrices.get(item.documentId)!.price
      return {
        price_data: {
          currency: 'eur',
          unit_amount: toCents(verifiedPrice),
          product_data: {
            name: item.name,
            ...(item.description
              ? { description: stripHtml(item.description).slice(0, 500) }
              : {}),
            images: toPublicImageUrl(item.imageUrl),
            metadata: {
              strapiId: String(item.id),
              slug: item.slug,
            },
          },
        },
        quantity: 1,
      }
    })

    const cgvAcceptedAt = new Date().toISOString()

    const session = await getStripe().checkout.sessions.create({
      mode: 'payment',
      line_items: lineItems,
      customer_email: strapiUser.email,
      locale: locale === 'fr' ? 'fr' : 'en',
      shipping_address_collection: {
        allowed_countries: ['FR', 'BE', 'CH', 'LU', 'MC'],
      },
      shipping_options: [
        {
          shipping_rate_data: {
            display_name:
              locale === 'fr' ? 'Livraison offerte' : 'Free shipping',
            type: 'fixed_amount',
            fixed_amount: {
              amount: 0,
              currency: 'eur',
            },
            delivery_estimate: {
              minimum: { unit: 'business_day', value: 2 },
              maximum: { unit: 'business_day', value: 5 },
            },
          },
        },
      ],
      allowed_payment_method_types: ['card'],
      success_url: `${siteUrl}/${locale}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl}/${locale}/panier?cancelled=1`,
      metadata: {
        locale,
        customerId: String(strapiUser.id),
        cgvAcceptedAt,
        cgvVersion: DEFAULT_CGV_VERSION,
        cartItems: JSON.stringify(
          uniqueItems.map((i) => ({
            id: i.id,
            documentId: i.documentId,
            name: i.name,
            slug: i.slug,
            // Always use the server-verified price in metadata
            price: strapiPrices.get(i.documentId)!.price,
            quantity: 1,
          }))
        ),
      },
    })

    return NextResponse.json({ url: session.url })
  } catch (err) {
    console.error('[checkout/session]', err)
    return NextResponse.json(
      { error: 'Failed to create checkout session' },
      { status: 500 }
    )
  }
}
