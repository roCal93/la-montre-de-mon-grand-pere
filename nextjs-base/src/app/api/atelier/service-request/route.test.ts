import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { getStrapiSessionJwt } from '@/lib/strapi-session-cookie'
import { getStrapiUserFromJwt } from '@/lib/strapi-login'
import { POST } from './route'

vi.mock('@/lib/strapi-session-cookie', () => ({ getStrapiSessionJwt: vi.fn() }))
vi.mock('@/lib/strapi-login', () => ({ getStrapiUserFromJwt: vi.fn() }))

const origin = 'https://atelier-preview.example'
const staging = 'https://strapi-staging-staging-69ae.up.railway.app'
const payload = {
  kind: 'new', type: 'reparation', description: 'La montre ne fonctionne plus.',
  submission_id: '9e199f0b-4f19-4b13-88f3-9f74109b76ca', new_watch: { marque: 'Omega' },
  request_photos: ['/9j/AAAAAAECAwQF', '/9j/AAAAAAECAwQG'],
}
const user = { id: 2, email: 'atelier-b@example.invalid', username: 'atelier-test-b' }

function request(data: unknown = payload, requestOrigin = origin) {
  return new NextRequest(`${origin}/api/atelier/service-request`, {
    method: 'POST',
    headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

describe('Atelier preview request authentication', () => {
  const jwt = vi.mocked(getStrapiSessionJwt)
  const getUser = vi.mocked(getStrapiUserFromJwt)
  const write = vi.fn()

  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('ATELIER_PREVIEW_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_STRAPI_URL', staging)
    vi.stubEnv('PUBLIC_API_ALLOWED_ORIGINS', '')
    jwt.mockReset().mockResolvedValue('test-client-jwt')
    getUser.mockReset().mockResolvedValue(user)
    write.mockReset().mockResolvedValue(Response.json({ data: { documentId: 'test-request' } }, { status: 201 }))
    vi.stubGlobal('fetch', write)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('authenticates and writes with the exact same Strapi JWT, without an Auth.js session', async () => {
    const result = await POST(request())
    expect(result.status).toBe(201)
    expect(getUser).toHaveBeenCalledWith('test-client-jwt')
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(`${staging}/api/service-requests`, expect.objectContaining({
      headers: { Authorization: 'Bearer test-client-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { type: payload.type, description: payload.description, request_photos: payload.request_photos, submission_id: payload.submission_id, new_watch: payload.new_watch } }),
    }))
  })

  it('rejects a missing or invalid Strapi session before any write', async () => {
    jwt.mockResolvedValueOnce(null)
    expect((await POST(request())).status).toBe(401)
    getUser.mockResolvedValueOnce(null)
    expect((await POST(request())).status).toBe(401)
    expect(write).not.toHaveBeenCalled()
  })

  it('rejects non-test users', async () => {
    getUser.mockResolvedValueOnce({ ...user, email: 'other@example.invalid' })
    expect((await POST(request())).status).toBe(403)
    expect(write).not.toHaveBeenCalled()
  })

  it('rejects cross-origin requests and production before authentication', async () => {
    expect((await POST(request(payload, 'https://wrong.example'))).status).toBe(403)
    vi.stubEnv('VERCEL_ENV', 'production')
    expect((await POST(request())).status).toBe(403)
    expect(jwt).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('rejects missing required photos without writing to Strapi', async () => {
    expect((await POST(request({ ...payload, request_photos: [payload.request_photos[0]] }))).status).toBe(400)
    expect(write).not.toHaveBeenCalled()
  })

  it('rejects forged ownership and propagates a denied watch request', async () => {
    expect((await POST(request({ ...payload, customer: 1 }))).status).toBe(400)
    expect(write).not.toHaveBeenCalled()
    write.mockResolvedValueOnce(Response.json({ error: 'Not found' }, { status: 404 }))
    expect((await POST(request())).status).toBe(404)
  })
})
