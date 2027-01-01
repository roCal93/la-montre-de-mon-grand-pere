import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchHomePageData } from './home-page-data'
import { PAGE_POPULATE } from './page-populate'

const fetchMock = vi.fn<typeof fetch>()

const populatedHome = {
  data: [
    {
      documentId: 'home-id',
      title: 'Accueil',
      slug: 'home',
      sections: [{ id: 1, blocks: [{ __component: 'blocks.text-block' }] }],
    },
  ],
  meta: { pagination: { page: 1, pageSize: 1, pageCount: 1, total: 1 } },
}

const emptyPage = { data: [], meta: { pagination: { total: 0 } } }

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status })

const queryAt = (index: number) =>
  new URL(String(fetchMock.mock.calls[index]?.[0])).searchParams

describe('home page recovery', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('NEXT_PUBLIC_STRAPI_URL', 'https://strapi.example.test')
    vi.stubEnv('STRAPI_API_TOKEN', 'test-token')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('keeps the existing populated query when it succeeds', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(populatedHome))
    expect(await fetchHomePageData('fr', false)).toEqual(populatedHome)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(queryAt(0).get('populate[0]')).toBe(PAGE_POPULATE.split(',')[0])
    expect(queryAt(0).get('status')).toBe('published')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      next: { revalidate: 0 },
    })
  })

  it('retries a rejected populate query using explicit block fragments', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: 'Invalid populate' } }, 400)
      )
      .mockResolvedValueOnce(jsonResponse(populatedHome))

    expect(await fetchHomePageData('fr', false)).toEqual(populatedHome)
    const query = queryAt(1)
    const fragments = 'populate[sections][populate][blocks][on]'
    expect(
      query.get(`${fragments}[blocks.cards-block][populate][cards][populate][image]`)
    ).toBe('true')
    expect(query.get(`${fragments}[blocks.text-block][populate]`)).toBe('*')
    expect(query.get('populate[seoImage]')).toBe('true')
    expect(query.get('filters[slug][$eq]')).toBe('home')
    expect(query.get('locale')).toBe('fr')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('falls back to French if neither query finds the requested locale', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(emptyPage))
      .mockResolvedValueOnce(jsonResponse(emptyPage))
      .mockResolvedValueOnce(jsonResponse(populatedHome))

    expect(await fetchHomePageData('en', false)).toEqual(populatedHome)
    expect([0, 1, 2].map((index) => queryAt(index).get('locale'))).toEqual([
      'en',
      'en',
      'fr',
    ])
  })

  it('rejects a failed recovery instead of returning a cacheable placeholder', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(emptyPage))
    await expect(fetchHomePageData('fr', false)).rejects.toThrow(
      'No populated home page returned for locale fr'
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)

    fetchMock.mockResolvedValueOnce(jsonResponse(populatedHome))
    expect(await fetchHomePageData('fr', false)).toEqual(populatedHome)
  })
})
