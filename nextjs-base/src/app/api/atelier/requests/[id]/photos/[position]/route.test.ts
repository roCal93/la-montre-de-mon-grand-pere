import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getStrapiSessionJwt } from '@/lib/strapi-session-cookie'
import { getStrapiUserFromJwt } from '@/lib/strapi-login'
import { GET } from './route'

vi.mock('@/lib/strapi-session-cookie', () => ({ getStrapiSessionJwt: vi.fn() }))
vi.mock('@/lib/strapi-login', () => ({ getStrapiUserFromJwt: vi.fn() }))

const id = 'abcdefghijklmnopqrstuvwx'
const staging = 'https://strapi-staging-staging-69ae.up.railway.app'
const request = new Request(`https://atelier-preview.example/api/atelier/requests/${id}/photos/0`)
const params = (position = '0') => ({ params: Promise.resolve({ id, position }) })
const user = { id: 2, email: 'atelier-b@example.invalid', username: 'test-b' }

describe('private Atelier photo API', () => {
  const jwt = vi.mocked(getStrapiSessionJwt)
  const getUser = vi.mocked(getStrapiUserFromJwt)
  const upstream = vi.fn()
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('ATELIER_PREVIEW_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_STRAPI_URL', staging)
    jwt.mockReset().mockResolvedValue('test-jwt')
    getUser.mockReset().mockResolvedValue(user)
    upstream.mockReset().mockResolvedValue(new Response(new Uint8Array([255, 216, 255, 217]), { headers: { 'Content-Type': 'image/jpeg' } }))
    vi.stubGlobal('fetch', upstream)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  it('uses the exact caller JWT and returns an uncached image', async () => {
    const response = await GET(request, params())
    expect(response.status).toBe(200)
    expect(getUser).toHaveBeenCalledWith('test-jwt')
    expect(upstream).toHaveBeenCalledWith(`${staging}/api/atelier/requests/${id}/photos/0`, expect.objectContaining({
      headers: { Authorization: 'Bearer test-jwt' }, cache: 'no-store', redirect: 'error',
    }))
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(response.headers.get('Content-Type')).toBe('image/jpeg')
  })
  it('never accesses upstream on invalid user or position, or production', async () => {
    expect((await GET(request, params('8'))).status).toBe(404)
    jwt.mockResolvedValueOnce(null)
    expect((await GET(request, params())).status).toBe(401)
    getUser.mockResolvedValueOnce({ ...user, email: 'other@example.invalid' })
    expect((await GET(request, params())).status).toBe(404)
    vi.stubEnv('VERCEL_ENV', 'production')
    expect((await GET(request, params())).status).toBe(404)
    expect(upstream).not.toHaveBeenCalled()
  })
  it('preserves ownership denial and rejects non-image responses', async () => {
    upstream.mockResolvedValueOnce(Response.json({}, { status: 404 }))
    expect((await GET(request, params())).status).toBe(404)
    upstream.mockResolvedValueOnce(Response.json({ secret: 'wrong format' }))
    const response = await GET(request, params())
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('wrong format')
  })
})
