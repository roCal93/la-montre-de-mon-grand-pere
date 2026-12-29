import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { redirect } from 'next/navigation'
import { strapiAuthGet } from '@/lib/strapi-auth-client'
import Link from 'next/link'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'
import { privateWatchLabel } from '@/lib/atelier/request'
import { type AtelierWatch, formatAtelierDate } from '@/lib/atelier/watch'

interface WatchFile {
  documentId: string
  reference: string
  createdAt: string
  dateReception?: string
  dateMiseEnVente?: string
  product?: { name: string }
}

interface StrapiList<T> {
  data: T[]
}

function formatWatchFileDate(value?: string) {
  if (!value) return null

  return new Date(value).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

export default async function MesMontrePage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const strapiUser = await getCurrentStrapiUser()

  if (!strapiUser) redirect(`/${locale}/espace-client/connexion`)

  const atelierPreview = isAtelierPreviewEnabled(process.env) && isAtelierTestAccount(strapiUser.email)
  const { data, error: legacyError } = await strapiAuthGet<StrapiList<WatchFile>>(
    '/watch-files?sort=createdAt:desc&populate[product]=true',
    0
  )

  const watchFiles = data?.data ?? []
  const privateResult = atelierPreview
    ? await strapiAuthGet<StrapiList<AtelierWatch>>('/atelier/my-watches', 0)
    : null
  const privateWatches = privateResult?.data?.data ?? []
  const privateError = atelierPreview && (privateResult?.error || !Array.isArray(privateResult?.data?.data))

  return (
    <div>
      <p className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.18em] text-neutral-500">
        Espace client
      </p>
      <h1 className="mt-2 text-3xl font-semibold tracking-[0.01em] text-neutral-900 dark:text-white">
        Mes montres
      </h1>
      <p className="mt-1 text-sm text-neutral-500">
        {atelierPreview ? 'Vos montres et leur historique de prestations.' : 'Dossiers de réparation de vos montres'}
      </p>

      {atelierPreview && (
        <>
          {privateError ? (
            <p role="alert" className="mt-8 border border-neutral-200 p-5 text-sm dark:border-neutral-700">
              Impossible de charger vos fiches Atelier. Réessayez ultérieurement.
            </p>
          ) : privateWatches.length > 0 ? (
            <section className="mt-8">
              <h2 className="mb-4 text-lg font-medium text-neutral-900 dark:text-white">Mes fiches Atelier</h2>
              <ul className="grid gap-4 sm:grid-cols-2">
                {privateWatches.map(watch => (
                  <li key={watch.documentId}>
                    <Link
                      href={`/${locale}/espace-client/mes-montres/atelier/${watch.documentId}`}
                      className="group flex h-full flex-col gap-3 border border-neutral-200 bg-white p-5 shadow-sm transition-all hover:border-neutral-400 hover:shadow-md dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-neutral-500"
                    >
                      <div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">{watch.source === 'purchase' ? 'Achat' : 'Demande de service'}</p>
                        <h3 className="mt-1 break-words text-base font-semibold text-neutral-900 dark:text-white">{privateWatchLabel(watch)}</h3>
                      </div>
                      {(watch.mouvement || watch.calibre) && (
                        <p className="text-sm text-neutral-500 dark:text-neutral-400">{[watch.mouvement, watch.calibre].filter(Boolean).join(' · ')}</p>
                      )}
                      <p className="text-xs text-neutral-400">Ajoutée le {formatAtelierDate(watch.createdAt)}</p>
                      <span className="mt-auto pt-2 font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.08em] text-neutral-600 group-hover:text-black dark:text-neutral-400 dark:group-hover:text-white">Voir la fiche</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {legacyError && <p className="mt-4 text-sm text-neutral-500 dark:text-neutral-400">Les dossiers historiques sont momentanément indisponibles.</p>}
          {!privateError && privateWatches.length === 0 && watchFiles.length === 0 && (
            <div className="mt-8 border border-dashed border-neutral-200 p-8 text-center dark:border-neutral-700">
              <p className="text-sm text-neutral-500 dark:text-neutral-400">Vous n’avez pas encore de fiche montre Atelier.</p>
              <Link href={`/${locale}/espace-client/demandes-de-service/nouvelle`} className="mt-4 inline-block border border-black bg-black px-5 py-3 text-sm text-white dark:border-white dark:bg-white dark:text-black">Faire une demande</Link>
            </div>
          )}
          {watchFiles.length > 0 && <h2 className="mt-10 text-lg font-medium text-neutral-900 dark:text-white">Mes dossiers historiques</h2>}
        </>
      )}

      {watchFiles.length === 0 ? (
        atelierPreview ? null : (
        <div className="mt-12 text-center border border-dashed border-neutral-200 bg-white py-16 px-6 dark:border-neutral-700 dark:bg-neutral-900">
          <p className="text-neutral-500 text-sm dark:text-neutral-400">
            Aucun dossier de réparation pour le moment.
          </p>
          <p className="mt-2 text-xs text-neutral-400">
            Vos dossiers apparaîtront ici.
          </p>
        </div>
        )
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {watchFiles.map((wf) => {
            const primaryDate =
              wf.dateMiseEnVente ?? wf.dateReception ?? wf.createdAt
            const formattedPrimaryDate = formatWatchFileDate(primaryDate)

            return (
              <li key={wf.documentId}>
                <Link
                  href={`/${locale}/espace-client/mes-montres/${wf.documentId}`}
                  className="group flex flex-col gap-3 border border-neutral-200 bg-white p-5 shadow-sm hover:border-neutral-400 hover:shadow-md transition-all dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-neutral-500"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-neutral-900 truncate dark:text-white">
                        {wf.product?.name ?? wf.reference}
                      </p>
                      <p className="mt-0.5 font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.12em] text-neutral-400 truncate">
                        Dossier {wf.reference}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 text-xs text-neutral-400">
                    <span>{formattedPrimaryDate ?? ''}</span>
                  </div>

                  <span className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.08em] text-neutral-600 group-hover:text-black transition-colors mt-1 dark:text-neutral-400 dark:group-hover:text-white">
                    Voir le dossier
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
