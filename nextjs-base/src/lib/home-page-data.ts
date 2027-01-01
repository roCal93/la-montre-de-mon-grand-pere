import { unstable_cache } from 'next/cache'
import { cache } from 'react'
import { createStrapiClient } from '@/lib/strapi-client'
import { DEFAULT_STRAPI_URL } from '@/lib/constants'
import { PAGE_POPULATE } from '@/lib/page-populate'
import type { Page, PageCollectionResponse } from '@/types/strapi'

// Keep the previously validated query as the first choice. If Strapi rejects
// its dotted paths, use the per-component population strategy for dynamic zones.
export const HOME_POPULATE_FRAGMENTS = {
  sections: {
    populate: {
      blocks: {
        on: {
          'blocks.text-block': { populate: '*' },
          'blocks.image-block': { populate: { image: true } },
          'blocks.background-block': {
            populate: { image: true, imageDesktop: true },
          },
          'blocks.button-block': {
            populate: { buttons: { populate: { file: true } } },
          },
          'blocks.hero-block-simple-text': { populate: '*' },
          'blocks.text-image-block': { populate: { images: true } },
          'blocks.contact-form-block': { populate: { privacyPolicy: true } },
          'blocks.product-list-block': { populate: { category: true } },
          'blocks.cards-block': {
            populate: { cards: { populate: { image: true } } },
          },
          'blocks.blank-block': { populate: '*' },
        },
      },
    },
  },
  seoImage: true,
  localizations: true,
}

export async function fetchHomePageData(
  locale: string,
  isDraft: boolean
): Promise<PageCollectionResponse> {
  const client = createStrapiClient({
    apiUrl: process.env.NEXT_PUBLIC_STRAPI_URL || DEFAULT_STRAPI_URL,
    apiToken: isDraft
      ? process.env.STRAPI_PREVIEW_TOKEN || process.env.STRAPI_API_TOKEN
      : process.env.STRAPI_API_TOKEN,
  })

  // Only retry French when the requested locale actually differs.
  const locales = locale === 'fr' ? ['fr'] : [locale, 'fr']

  for (const requestedLocale of locales) {
    for (const populate of [PAGE_POPULATE, HOME_POPULATE_FRAGMENTS]) {
      const result = await client.findMany<Page>('pages', {
        filters: { slug: { $eq: 'home' } },
        fields: [
          'title',
          'hideTitle',
          'slug',
          'seoTitle',
          'seoDescription',
          'noIndex',
          'locale',
        ],
        populate,
        locale: requestedLocale,
        publicationState: isDraft ? 'preview' : 'live',
        // Cache successful results below, rather than caching raw empty responses
        // or layering a second data cache over the home-page cache.
        next: { revalidate: 0 },
      })

      if (result.data?.[0] && Array.isArray(result.data[0].sections)) {
        return result
      }
    }
  }

  // Reject the cache callback on failure so a transient Strapi failure cannot
  // persist the synthetic "Bienvenue" page for an entire hour.
  throw new Error(`No populated home page returned for locale ${locale}`)
}

const getCachedHomePageData = unstable_cache(
  async (locale: string) => fetchHomePageData(locale, false),
  ['home-page-v2', PAGE_POPULATE, JSON.stringify(HOME_POPULATE_FRAGMENTS)],
  { revalidate: 3600, tags: ['strapi-pages'] }
)

function fallbackHomePage(locale: string): PageCollectionResponse {
  return {
    data: [
      {
        id: 1,
        documentId: 'fallback-home',
        title: 'Bienvenue',
        slug: 'home',
        seoTitle: 'Accueil',
        seoDescription: [
          {
            type: 'paragraph',
            children: [{ type: 'text', text: "Page d'accueil" }],
          },
        ],
        noIndex: false,
        locale,
        sections: [],
        seoImage: undefined,
      },
    ],
    meta: { pagination: { page: 1, pageSize: 1, pageCount: 1, total: 1 } },
  } as PageCollectionResponse
}

// React cache only deduplicates reads during the current render. The fallback
// is deliberately created outside the persistent Next.js cache.
export const getHomePageData = cache(async (locale: string, isDraft = false) => {
  try {
    return isDraft
      ? await fetchHomePageData(locale, true)
      : await getCachedHomePageData(locale)
  } catch {
    console.warn(`[home] Could not load the populated home page (${locale})`)
    return fallbackHomePage(locale)
  }
})
