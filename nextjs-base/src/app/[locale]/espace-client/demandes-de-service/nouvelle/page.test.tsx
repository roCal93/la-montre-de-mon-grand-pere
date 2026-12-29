import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getCurrentStrapiUserMock, redirectMock, strapiAuthGetMock } =
  vi.hoisted(() => ({
    getCurrentStrapiUserMock: vi.fn(),
    redirectMock: vi.fn((url: string) => {
      throw new Error(`REDIRECT:${url}`)
    }),
    strapiAuthGetMock: vi.fn(),
  }))

vi.mock('@/lib/strapi-session-cookie', () => ({
  getCurrentStrapiUser: getCurrentStrapiUserMock,
}))

vi.mock('next/navigation', () => ({
  redirect: redirectMock,
}))

vi.mock('@/lib/strapi-auth-client', () => ({
  strapiAuthGet: strapiAuthGetMock,
}))

vi.mock('./NouvelleDemandeForm', () => ({
  NouvelleDemandeForm: ({
    locale,
    watchFiles,
  }: {
    locale: string
    watchFiles: Array<{ documentId: string; reference: string }>
  }) => ({
    type: 'NouvelleDemandeForm',
    props: { locale, watchFiles },
  }),
}))

vi.mock('./AtelierDemandeForm', () => ({ AtelierDemandeForm: () => null }))

import NouvelleDemandeServicePage from './page'

describe('NouvelleDemandeServicePage', () => {
  beforeEach(() => {
    getCurrentStrapiUserMock.mockReset()
    redirectMock.mockClear()
    strapiAuthGetMock.mockReset()
  })

  afterEach(() => { vi.unstubAllEnvs() })

  it('redirects unauthenticated users to login', async () => {
    getCurrentStrapiUserMock.mockResolvedValue(null)

    await expect(
      NouvelleDemandeServicePage({
        params: Promise.resolve({ locale: 'fr' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('REDIRECT:/fr/espace-client/connexion')
  })

  it('loads watch files for authenticated users', async () => {
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 1,
      email: 'client@example.com',
      username: 'client',
    })
    strapiAuthGetMock.mockResolvedValue({
      data: {
        data: [
          {
            documentId: 'watch_1',
            reference: 'MGP0001',
            product: { name: 'Omega' },
          },
        ],
      },
    })

    const result = await NouvelleDemandeServicePage({
      params: Promise.resolve({ locale: 'fr' }),
      searchParams: Promise.resolve({}),
    })

    expect(strapiAuthGetMock).toHaveBeenCalledWith(
      '/watch-files?fields[0]=reference&sort=createdAt:desc&populate[product][fields][0]=name',
      0
    )
    expect(result).toMatchObject({
      props: {
        locale: 'fr',
        watchFiles: [
          {
            documentId: 'watch_1',
            reference: 'MGP0001',
          },
        ],
      },
    })
    expect(redirectMock).not.toHaveBeenCalled()
  })

  it('loads private watches directly and passes the requested watch to the Atelier form', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('ATELIER_PREVIEW_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_STRAPI_URL', 'https://strapi-staging-staging-69ae.up.railway.app')
    getCurrentStrapiUserMock.mockResolvedValue({
      id: 2, email: 'atelier-b@example.invalid', username: 'atelier-test-b',
    })
    const watch = { documentId: 'bbbbbbbbbbbbbbbbbbbbbbbb', reference: 'MGP-M-test', marque: 'Omega' }

    strapiAuthGetMock
      .mockResolvedValueOnce({ data: { data: [] }, error: null })
      .mockResolvedValueOnce({ data: { data: [watch] }, error: null })

    const result = await NouvelleDemandeServicePage({
      params: Promise.resolve({ locale: 'fr' }),
      searchParams: Promise.resolve({ watch: watch.documentId }),
    })

    expect(strapiAuthGetMock).toHaveBeenCalledWith('/atelier/my-watches', 0)
    expect(result).toMatchObject({
      props: { locale: 'fr', privateWatches: [watch], initialWatchId: watch.documentId },
    })
  })
})
