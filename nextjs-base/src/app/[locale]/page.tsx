import { getHomePageData } from '@/lib/home-page-data'
import { getPageSEO } from '@/lib/seo'
import { cleanImageUrl } from '@/lib/strapi'
import { getHreflangAlternates } from '@/lib/hreflang'
import { Layout } from '@/components/layout'
import { Hero } from '@/components/sections/Hero'
import { SectionGeneric } from '@/components/sections/SectionGeneric'
import { StrapiBlock } from '@/types/strapi'
import { DynamicBlock } from '@/types/custom'

type OpeningDay = {
  dayLabel: string
  isClosedAllDay?: boolean | null
  firstPeriodOpenTime?: string | null
  firstPeriodCloseTime?: string | null
  secondPeriodOpenTime?: string | null
  secondPeriodCloseTime?: string | null
}

type HomePreloadLink = {
  rel: string
  href: string
  as?: string
  fetchpriority?: string
}

export const getSharedOpeningDays = (sections: unknown[]): OpeningDay[] => {
  for (const section of sections) {
    const blocks = (section as { blocks?: unknown[] }).blocks
    if (!Array.isArray(blocks)) continue

    for (const block of blocks) {
      const component = (block as { __component?: string }).__component
      const openingDays = (block as { openingDays?: unknown }).openingDays
      if (
        component === 'blocks.text-map-block' &&
        Array.isArray(openingDays) &&
        openingDays.length > 0
      ) {
        return openingDays as OpeningDay[]
      }
    }
  }

  return []
}

// Normalize container width coming from Strapi to the allowed values
export const normalizeContainerWidth = (
  width: unknown
): 'small' | 'medium' | 'large' | 'full' => {
  if (
    width === 'small' ||
    width === 'medium' ||
    width === 'large' ||
    width === 'full'
  )
    return width
  return 'medium'
}

export function buildHomeImagePreloadLinks(
  strapiUrl: string | undefined,
  imageUrls: Array<string | undefined>
): HomePreloadLink[] {
  return imageUrls
    .filter((imageUrl): imageUrl is string => typeof imageUrl === 'string')
    .map(cleanImageUrl)
    .filter((imageUrl): imageUrl is string => typeof imageUrl === 'string')
    .map((imageUrl) => ({
      rel: 'preload',
      href: imageUrl.startsWith('/') ? `${strapiUrl}${imageUrl}` : imageUrl,
      as: 'image',
      fetchpriority: 'high',
    }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params

  // Fetch home data to get the first image for preload
  const res = await getHomePageData(locale, false)
  const page = res?.data?.[0]
  const firstBlock = page?.sections?.[0]?.blocks?.[0] as
    | {
        image?: { url: string }
        workItems?: Array<{ image?: { url: string } }>
      }
    | undefined
  const firstImage = firstBlock?.image

  // Check for carousel workItems images
  const firstWorkItemImage = firstBlock?.workItems?.[0]?.image

  const links = buildHomeImagePreloadLinks(process.env.NEXT_PUBLIC_STRAPI_URL, [
    firstImage?.url,
    firstWorkItemImage?.url,
  ])

  // SEO per-locale: fetch home metadata for the active locale
  const seo = await getPageSEO('home', false, locale)

  // Build hreflang alternate links for multilingual SEO
  const localizations = page?.localizations || []
  const allLocales = [
    { locale: page?.locale || locale, slug: 'home' },
    ...localizations.map((loc) => ({
      locale: loc.locale || 'fr',
      slug: 'home',
    })),
  ]
  const alternates = getHreflangAlternates('home', allLocales)

  return {
    ...seo,
    alternates,
    other: links,
  }
}

export default async function HomeLocale({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams?: Promise<{ draft?: string }>
}) {
  const { locale } = await params

  const sparams = searchParams ? await searchParams : undefined
  const isDraft = sparams?.draft === 'true'

  // Bypass cache when Draft Mode is enabled (preview mode) regardless of draft/published status
  const res = await getHomePageData(locale, isDraft)

  const page = res?.data?.[0]

  if (!page) {
    return (
      <Layout locale={locale}>
        <div style={{ color: 'red', padding: 32, textAlign: 'center' }}>
          Erreur : page &quot;home&quot; introuvable dans Strapi pour la locale{' '}
          {locale}.
        </div>
      </Layout>
    )
  }

  const getText = (value: unknown) =>
    typeof value === 'string'
      ? value
      : (value as StrapiBlock[])
          ?.map(
            (block) =>
              block.children?.map((child) => child.text || '').join('') || ''
          )
          .join('\n') || ''

  const sections = Array.isArray(page.sections) ? page.sections : []
  const sharedOpeningDays = getSharedOpeningDays(sections)

  return (
    <Layout locale={locale}>
      {!page.hideTitle && <Hero title={getText(page.title)} />}

      {sections.map((section, sectionIndex) => (
        <SectionGeneric
          key={section.id}
          identifier={section.identifier}
          title={section.hideTitle ? undefined : section.title}
          blocks={section.blocks as DynamicBlock[]}
          sharedOpeningDays={sharedOpeningDays}
          locale={locale}
          containerWidth={normalizeContainerWidth(section.containerWidth)}
          isFirstSection={sectionIndex === 0}
          spacingTop={
            section.spacingTop as
              | 'none'
              | 'small'
              | 'medium'
              | 'large'
              | undefined
          }
          spacingBottom={
            section.spacingBottom as
              | 'none'
              | 'small'
              | 'medium'
              | 'large'
              | undefined
          }
        />
      ))}
    </Layout>
  )
}
