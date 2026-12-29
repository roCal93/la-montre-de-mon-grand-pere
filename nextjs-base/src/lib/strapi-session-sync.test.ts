import { describe, it, expect, vi } from 'vitest'
import { resolveStrapiSessionIdentity } from './strapi-session-sync'

const user = { id: 3, email: 'atelier-pro@example.invalid', username: 'atelier-test-pro' }
describe('Strapi session synchronization', () => {
  it('reuses a verified matching cookie', async () => {
    const lookup = vi.fn(async () => user)
    expect(await resolveStrapiSessionIdentity('ATELIER-PRO@example.invalid', 'test-jwt', lookup))
      .toEqual({ id: '3', email: user.email, name: user.username, strapiJwt: 'test-jwt' })
    expect(lookup).toHaveBeenCalledWith('test-jwt')
  })
  it('denies a different identity even if the cookie is valid', async () => {
    expect(await resolveStrapiSessionIdentity('atelier-a@example.invalid', 'test-jwt', async () => user)).toBeNull()
  })
  it('rejects invalid and missing cookies', async () => {
    const lookup = vi.fn(async () => null)
    expect(await resolveStrapiSessionIdentity(user.email, null, lookup)).toBeNull()
    expect(lookup).not.toHaveBeenCalled()
    expect(await resolveStrapiSessionIdentity(user.email, 'invalid', lookup)).toBeNull()
  })
  it('rejects invalid user ids', async () => {
    expect(await resolveStrapiSessionIdentity(user.email, 'test-jwt', async () => ({ ...user, id: 0 }))).toBeNull()
  })
})
