export type CustomerLoginOutcome =
  | 'success'
  | 'invalid-credentials'
  | 'rate-limited'
  | 'unavailable'
  | 'sync-failed'

type LoginActions = {
  resetSession: () => Promise<void>
  createSession: (email: string, password: string) => Promise<number>
  syncSession: (email: string) => Promise<unknown>
  waitForSession: (email: string) => Promise<boolean>
}

/** Once Strapi has accepted credentials, never describe a synchronization error as a wrong password. */
export async function loginWithStrapiSession(
  email: string,
  password: string,
  actions: LoginActions
): Promise<CustomerLoginOutcome> {
  const normalizedEmail = email.trim().toLowerCase()
  let status: number
  try {
    await actions.resetSession()
    status = await actions.createSession(normalizedEmail, password)
  } catch {
    return 'unavailable'
  }

  if (status === 401) return 'invalid-credentials'
  if (status === 429) return 'rate-limited'
  if (status < 200 || status >= 300) return 'unavailable'

  // Synchronization only needs the existing httpOnly Strapi cookie, not the password.
  await actions.syncSession(normalizedEmail).catch(() => undefined)
  // The actual matching NextAuth session is the source of truth, even if a response was lost.
  return await actions.waitForSession(normalizedEmail).catch(() => false)
    ? 'success'
    : 'sync-failed'
}

export function sessionMatchesEmail(session: unknown, email: string): boolean {
  if (!session || typeof session !== 'object' || !('user' in session)) return false
  const user = session.user
  if (!user || typeof user !== 'object' || !('email' in user) || typeof user.email !== 'string') return false
  return !!email.trim() && user.email.trim().toLowerCase() === email.trim().toLowerCase()
}
