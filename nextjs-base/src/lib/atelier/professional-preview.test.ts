import { describe, expect, it } from 'vitest'
import { isAtelierProfessionalPreview } from './preview'

const env = {
  VERCEL_ENV: 'preview',
  ATELIER_PREVIEW_ENABLED: 'true',
  NEXT_PUBLIC_STRAPI_URL: 'https://strapi-staging-staging-69ae.up.railway.app',
}

describe('Atelier professional navigation', () => {
  it('is only available to the designated test identity', () => {
    expect(isAtelierProfessionalPreview(env, 'atelier-pro@example.invalid')).toBe(true)
    for (const email of ['atelier-a@example.invalid', 'atelier-b@example.invalid', 'atelier-admin@example.invalid', undefined]) {
      expect(isAtelierProfessionalPreview(env, email)).toBe(false)
    }
  })
  it('fails closed in production, with mismatched backend or disabled flag', () => {
    for (const override of [{ VERCEL_ENV: 'production' }, { NEXT_PUBLIC_STRAPI_URL: 'https://production.example.com' }, { ATELIER_PREVIEW_ENABLED: 'false' }]) {
      expect(isAtelierProfessionalPreview({ ...env, ...override }, 'atelier-pro@example.invalid')).toBe(false)
    }
  })
})
