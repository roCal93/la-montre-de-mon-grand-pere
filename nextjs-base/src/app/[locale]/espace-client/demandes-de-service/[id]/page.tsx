import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { strapiAuthGet } from '@/lib/strapi-auth-client'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'
import { isDocumentId, privateWatchLabel, type PrivateWatch } from '@/lib/atelier/request'
import { formatAtelierDate, REQUEST_STATUS_COLORS, REQUEST_STATUS_LABELS, REQUEST_TYPE_LABELS, type AtelierRequest } from '@/lib/atelier/watch'
import { AtelierThread } from '@/components/espace-client/AtelierThread'
import { AtelierPhotoGallery } from '@/components/espace-client/AtelierPhotoGallery'
import { AtelierQuotePanel } from '@/components/espace-client/AtelierQuotePanel'

type RequestDetail = AtelierRequest & { customer_watch?: PrivateWatch | null; watch_description?: string; watch_file?: { reference?: string; product?: { name?: string } } | null }

export default async function AtelierRequestDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  if (!isAtelierPreviewEnabled(process.env) || !isDocumentId(id)) notFound()
  const user = await getCurrentStrapiUser()
  if (!user) redirect(`/${locale}/espace-client/connexion?from=${encodeURIComponent(`/${locale}/espace-client/demandes-de-service/${id}`)}`)
  if (!isAtelierTestAccount(user.email)) notFound()

  const result = await strapiAuthGet<{ data: RequestDetail }>(`/service-requests/${id}`, 0)
  if ([401, 403, 404].includes(result.status)) notFound()
  if (result.error || !result.data?.data) {
    return <p role="alert" className="border border-neutral-200 p-6 text-sm dark:border-neutral-700">Impossible de charger cette demande.</p>
  }
  const request = result.data.data
  if (request.documentId !== id || (!request.customer_watch && !(request.watch_file && request.atelier_photo_count))) notFound()
  const status = request.review_status ?? request.status

  return (
    <div className="max-w-4xl">
      <Link href={`/${locale}/espace-client/demandes-de-service`} className="text-sm text-neutral-500 underline">Retour aux demandes de service</Link>
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold text-neutral-900 dark:text-white">{REQUEST_TYPE_LABELS[request.type] ?? request.type}</h1>
          <p className="mt-2 text-sm text-neutral-500">{request.customer_watch ? privateWatchLabel(request.customer_watch) : request.watch_description || request.watch_file?.reference || 'Montre'} · {formatAtelierDate(request.createdAt)}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${REQUEST_STATUS_COLORS[status] ?? 'bg-neutral-100 text-neutral-700'}`}>
          {REQUEST_STATUS_LABELS[status] ?? status}
        </span>
      </div>
      <section className="mt-6 border border-neutral-200 p-5 dark:border-neutral-700">
        <h2 className="text-sm font-semibold">Votre demande initiale</h2>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{request.description}</p>
        {request.review_status === 'accepted' && <p className="mt-4 text-sm text-neutral-500">Mode staging : n’expédiez pas de montre et n’effectuez aucun paiement réel.</p>}
      </section>
      <AtelierPhotoGallery requestId={id} count={request.atelier_photo_count} />
      {request.customer_watch && request.review_status === 'accepted' && <AtelierQuotePanel requestId={id} />}
      {request.customer_watch && <AtelierThread key={id} requestId={id} />}
    </div>
  )
}
