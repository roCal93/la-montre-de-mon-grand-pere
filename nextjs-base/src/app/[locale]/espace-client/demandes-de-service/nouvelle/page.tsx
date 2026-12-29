'use server'

import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { redirect } from 'next/navigation'
import { strapiAuthGet } from '@/lib/strapi-auth-client'
import { NouvelleDemandeForm } from './NouvelleDemandeForm'
import { AtelierDemandeForm } from './AtelierDemandeForm'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'
import type { PrivateWatch } from '@/lib/atelier/request'
import Link from 'next/link'

interface WatchFile {
  documentId: string
  reference: string
  product?: { name: string }
}

export default async function NouvelleDemandeServicePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ watch?: string | string[] }>
}) {
  const { locale } = await params
  const strapiUser = await getCurrentStrapiUser()

  if (!strapiUser) redirect(`/${locale}/espace-client/connexion`)

  const legacy = await strapiAuthGet<{ data: WatchFile[] }>(
    '/watch-files?fields[0]=reference&sort=createdAt:desc&populate[product][fields][0]=name',
    0
  )
  const legacyEntries = legacy.data?.data
  const watchFiles = (Array.isArray(legacyEntries) ? legacyEntries : []).map(
    (watch) => ({
      documentId: watch.documentId,
      reference: watch.reference,
      product: watch.product?.name ? { name: watch.product.name } : undefined,
    }),
  )

  if (isAtelierPreviewEnabled(process.env) && isAtelierTestAccount(strapiUser.email)) {
    const requests = await strapiAuthGet<{ data: PrivateWatch[] }>(
      '/atelier/my-watches',
      0,
    )
    const entries = requests.data?.data
    if (requests.error || !Array.isArray(entries)) {
      return (
        <div role="alert" className="border border-neutral-200 p-6 text-sm dark:border-neutral-700">
          Impossible de charger vos montres Atelier. Réessayez ultérieurement.
          <Link href={`/${locale}/espace-client/demandes-de-service`} className="mt-3 block underline">Retour aux demandes</Link>
        </div>
      )
    }

    const { watch } = await searchParams

    return (
      <AtelierDemandeForm
        locale={locale}
        watchFiles={watchFiles}
        privateWatches={entries}
        initialWatchId={typeof watch === 'string' ? watch : undefined}
        legacyUnavailable={Boolean(legacy.error)}
      />
    )
  }

  return <NouvelleDemandeForm locale={locale} watchFiles={watchFiles} />
}
