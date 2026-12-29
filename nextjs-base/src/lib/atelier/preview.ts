/** Temporary, fail-closed gate: only the designated preview and test identities. */
const STAGING_STRAPI_URL = 'https://strapi-staging-staging-69ae.up.railway.app'
const TEST_ACCOUNTS = new Set(['atelier-a@example.invalid', 'atelier-b@example.invalid'])

type PreviewEnv = Record<string, string | undefined>

export function isAtelierPreviewEnabled(env: PreviewEnv): boolean {
  return env.VERCEL_ENV === 'preview' &&
    env.ATELIER_PREVIEW_ENABLED === 'true' &&
    env.NEXT_PUBLIC_STRAPI_URL === STAGING_STRAPI_URL
}

export function isAtelierTestAccount(email: string | null | undefined): boolean {
  return !!email && TEST_ACCOUNTS.has(email.trim().toLowerCase())
}

/** Navigation hint only; the Strapi professional endpoint verifies the current role. */
export function isAtelierProfessionalPreview(env: PreviewEnv, email: string | null | undefined): boolean {
  return isAtelierPreviewEnabled(env) && email?.trim().toLowerCase() === 'atelier-pro@example.invalid'
}
