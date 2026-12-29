import { describe, it, expect, vi } from 'vitest'
import { loginWithStrapiSession, sessionMatchesEmail } from './customer-login-flow'

function actions(status = 200, synchronized = true) {
  return {
    resetSession: vi.fn(async () => {}),
    createSession: vi.fn(async (_email: string, _password: string) => status),
    syncSession: vi.fn(async (_email: string) => undefined),
    waitForSession: vi.fn(async (_email: string) => synchronized),
  }
}
const email = 'atelier-pro@example.invalid'
describe('customer login', () => {
  it('synchronizes only once with the verified email, never sending password again', async () => {
    const a = actions()
    expect(await loginWithStrapiSession(email.toUpperCase(), 'test-password', a)).toBe('success')
    expect(a.createSession).toHaveBeenCalledWith(email, 'test-password')
    expect(a.syncSession).toHaveBeenCalledExactlyOnceWith(email)
    expect(a.waitForSession).toHaveBeenCalledWith(email)
  })
  it('does not attempt sync after credential errors or unavailable server', async () => {
    for (const [status, outcome] of [[401, 'invalid-credentials'], [403, 'unavailable'], [429, 'rate-limited'], [503, 'unavailable']] as const) {
      const a = actions(status)
      expect(await loginWithStrapiSession(email, 'test-password', a)).toBe(outcome)
      expect(a.syncSession).not.toHaveBeenCalled()
    }
  })
  it('does not submit credentials if the previous session cannot be reset', async () => {
    const a = actions()
    a.resetSession.mockRejectedValueOnce(new Error('offline'))
    expect(await loginWithStrapiSession(email, 'test-password', a)).toBe('unavailable')
    expect(a.createSession).not.toHaveBeenCalled()
  })
  it('does not mistake incomplete synchronization for wrong credentials', async () => {
    const a = actions(200, false)
    expect(await loginWithStrapiSession(email, 'test-password', a)).toBe('sync-failed')
  })
  it('uses the observed matching session even if signIn response fails', async () => {
    const a = actions()
    a.syncSession.mockRejectedValueOnce(new Error('response lost'))
    expect(await loginWithStrapiSession(email, 'test-password', a)).toBe('success')
  })
  it('does not accept a session belonging to another account', () => {
    expect(sessionMatchesEmail({ user: { email } }, email.toUpperCase())).toBe(true)
    expect(sessionMatchesEmail({ user: { email: 'atelier-a@example.invalid' } }, email)).toBe(false)
    expect(sessionMatchesEmail({}, email)).toBe(false)
  })
})
