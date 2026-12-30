import { describe, expect, it } from 'vitest'
import { resolvePostLoginPath } from './customer-login-redirect'

describe('Atelier notification return links', () => {
  const fallback = '/fr/espace-client/tableau-de-bord'
  it('returns to client and professional conversation after login', () => {
    for (const path of ['/fr/espace-client/demandes-de-service/aaaaaaaaaaaaaaaaaaaaaaaa', '/fr/espace-client/admin/demandes-de-service/aaaaaaaaaaaaaaaaaaaaaaaa']) {
      expect(resolvePostLoginPath('fr', path)).toBe(path)
    }
  })
  it('rejects offsite or browser-normalised redirect and connection loops', () => {
    for (const path of ['//evil.example', '/\\evil.example', 'https://evil.example', '/%5cevil.example', '/a/..//evil.example', '/fr/espace-client/connexion?from=/foo', null]) {
      expect(resolvePostLoginPath('fr', path)).toBe(fallback)
    }
  })
})
