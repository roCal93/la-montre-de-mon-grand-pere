import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthGet } from '@/lib/strapi-auth-client'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId, privateWatchLabel } from '@/lib/atelier/request'
import { AtelierPhotoGallery } from '@/components/espace-client/AtelierPhotoGallery'
import {
  formatAtelierDate,
  REQUEST_STATUS_COLORS,
  REQUEST_STATUS_LABELS,
  REQUEST_TYPE_LABELS,
  type AtelierWatchDetail,
} from '@/lib/atelier/watch'

export default async function AtelierWatchPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  if (!isAtelierPreviewEnabled(process.env) || !isDocumentId(id)) notFound()
  const user = await getCurrentStrapiUser()
  if (!user) redirect(`/${locale}/espace-client/connexion`)
  if (!isAtelierTestAccount(user.email)) notFound()

  const listPath = `/${locale}/espace-client/mes-montres`
  const result = await strapiAuthGet<{ data: AtelierWatchDetail }>(`/atelier/my-watches/${id}`, 0)
  if (result.status === 404) notFound()

  const watch = result.data?.data
  if (result.error || !watch || !Array.isArray(watch.requests)) {
    return (
      <div role="alert" className="border border-neutral-200 p-6 text-sm dark:border-neutral-700">
        Impossible de charger cette fiche montre.
        <Link href={listPath} className="mt-3 block underline">Retour à mes montres</Link>
      </div>
    )
  }

  const facts = [
    { label: 'Marque', value: watch.marque },
    { label: 'Modèle', value: watch.modele },
    { label: 'Référence de la montre', value: watch.referencePiece },
    { label: 'Type de mouvement', value: watch.mouvement },
    { label: 'Calibre', value: watch.calibre },
  ]
  return (
    <div className="max-w-4xl">
      <Link href={listPath} className="text-sm text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white">
        ← Mes montres
      </Link>
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-3xl font-semibold tracking-[0.01em] text-neutral-900 dark:text-white">{privateWatchLabel(watch)}</h1>
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
            {watch.source === 'purchase' ? 'Montre achetée sur le site' : 'Montre enregistrée via une demande de service'} · Ajoutée le {formatAtelierDate(watch.createdAt)}
          </p>
          <p className="mt-2 break-all font-[family-name:var(--font-geist-mono)] text-[11px] text-neutral-500">Fiche {watch.reference}</p>
        </div>
        <Link href={`/${locale}/espace-client/demandes-de-service/nouvelle?watch=${watch.documentId}`} className="border border-black bg-black px-5 py-3 text-sm font-medium text-white hover:bg-neutral-800 dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200">
          Nouvelle demande
        </Link>
      </div>

      <section className="mt-8">
        <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-white">Identification</h2>
        <dl className="grid gap-x-6 gap-y-5 border border-neutral-200 bg-white p-5 sm:grid-cols-2 sm:p-6 dark:border-neutral-700 dark:bg-neutral-900">
          {facts.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{label}</dt>
              <dd className="mt-1 break-words text-sm text-neutral-900 dark:text-white">{value || 'Non renseigné'}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-10">
        <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-white">Historique des demandes ({watch.requests.length})</h2>
        {watch.requests.length === 0 ? (
          <p className="border border-dashed border-neutral-200 p-6 text-sm text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">Aucune demande de service pour cette montre.</p>
        ) : (
          <ol className="space-y-4">
            {watch.requests.map(request => (
              <li key={request.documentId} className="border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">{REQUEST_TYPE_LABELS[request.type] ?? request.type}</h3>
                    <p className="mt-1 text-xs text-neutral-500">{formatAtelierDate(request.createdAt)}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${REQUEST_STATUS_COLORS[request.review_status ?? request.status] ?? 'bg-neutral-100 text-neutral-700'}`}>
                    {REQUEST_STATUS_LABELS[request.review_status ?? request.status] ?? request.review_status ?? request.status}
                  </span>
                </div>
                <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-700 dark:text-neutral-200">{request.description}</p>
                {(request.review_response || request.admin_response) && (
                  <div className="mt-4 border-l-2 border-amber-400 bg-amber-50 p-3 dark:bg-amber-950">
                    <p className="text-xs font-medium text-amber-900 dark:text-amber-200">Réponse de l’atelier</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-amber-800 dark:text-amber-200">{request.review_response || request.admin_response}</p>
                  </div>
                )}
                {request.review_status === 'accepted' && <p className="mt-3 text-sm text-neutral-500">Consultez la demande pour retrouver le suivi de l’intervention, le rapport et les consignes de l’atelier.</p>}
                <AtelierPhotoGallery requestId={request.documentId} count={request.atelier_photo_count} />
                <Link href={`/${locale}/espace-client/demandes-de-service/${request.documentId}`}
                  className="mt-3 inline-block text-sm underline">Voir la demande et les messages</Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
