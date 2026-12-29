import type { StrapiUser } from './strapi-login'

/** A synchronization can only reuse a currently valid, same-identity Strapi session. */
export async function resolveStrapiSessionIdentity(
  email: string,
  jwt: string | null,
  lookup: (jwt: string) => Promise<StrapiUser | null>
) {
  if (!email.trim() || !jwt) return null
  const user = await lookup(jwt)
  if (!user || typeof user.email !== 'string' ||
      user.email.trim().toLowerCase() !== email.trim().toLowerCase() ||
      !Number.isSafeInteger(user.id) || user.id <= 0 ||
      typeof user.username !== 'string') return null

  return { id: String(user.id), email: user.email, name: user.username, strapiJwt: jwt }
}
