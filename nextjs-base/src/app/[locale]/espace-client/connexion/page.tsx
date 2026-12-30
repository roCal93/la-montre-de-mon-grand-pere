import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { redirect } from 'next/navigation'
import { ConnexionPageClient } from './ConnexionPageClient'
import { resolvePostLoginPath } from '@/lib/customer-login-redirect'

export default async function ConnexionPage({
  params, searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams?: Promise<{ from?: string | string[] }>
}) {
  const { locale } = await params
  const strapiUser = await getCurrentStrapiUser()

  if (strapiUser) {
    const from = (await searchParams)?.from
    redirect(resolvePostLoginPath(locale, typeof from === 'string' ? from : null))
  }

  return <ConnexionPageClient locale={locale} />
}
