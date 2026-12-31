import { getCurrentStrapiUser } from '@/lib/strapi-session-cookie'
import { redirect } from 'next/navigation'
import { strapiAuthGet } from '@/lib/strapi-auth-client'
import Link from 'next/link'
import { AtelierUnreadBadge } from '@/components/espace-client/AtelierUnread'
import { REQUEST_STATUS_COLORS, REQUEST_STATUS_LABELS } from '@/lib/atelier/watch'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from '@/lib/atelier/preview'

interface ServiceRequest {
  documentId: string
  type: string
  watch_description?: string
  watch_file?: {
    reference?: string
    product?: { name?: string }
  }
  status: string
  createdAt: string
  admin_response?: string
  customer_watch?: { documentId: string } | null
  atelier_photo_count?: number | null
  review_status?: string | null
  review_response?: string | null
}

interface StrapiList<T> {
  data: T[]
}

const TYPE_LABELS: Record<string, string> = {
  retour_garantie: 'Retour sous garantie',
  reparation: 'Réparation',
  nettoyage: 'Nettoyage',
  autre: 'Autre',
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  in_progress: 'En cours de traitement',
  quote_sent: 'Devis envoyé',
  accepted: 'Acceptée',
  completed: 'Terminée',
  cancelled: 'Annulée',
}

const STATUS_COLORS: Record<string, string> = {
  pending:
    'bg-stone-100 text-stone-600 dark:bg-neutral-700 dark:text-neutral-300',
  in_progress: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  quote_sent:
    'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300',
  accepted:
    'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300',
  completed:
    'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',
}

export default async function DemandesDeServicePage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const strapiUser = await getCurrentStrapiUser()

  if (!strapiUser) redirect(`/${locale}/espace-client/connexion`)

  const atelierPreview = isAtelierPreviewEnabled(process.env) && isAtelierTestAccount(strapiUser.email)
  const { data, error } = await strapiAuthGet<StrapiList<ServiceRequest>>(
    atelierPreview
      ? '/service-requests?sort=createdAt:desc'
      : '/service-requests?sort=createdAt:desc&populate[watch_file][fields][0]=reference&populate[watch_file][populate][product][fields][0]=name',
    0
  )

  const requests = data?.data ?? []

  return (
    <div>
      <div className="flex items-center justify-between gap-4 mb-2">
        <div>
          <p className="font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.18em] text-neutral-500">
            Espace client
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-[0.01em] text-neutral-900 dark:text-white">
            Demandes de service
          </h1>
        </div>
        <Link
          href={`/${locale}/espace-client/demandes-de-service/nouvelle`}
          className="shrink-0 border border-black bg-black px-4 py-2.5 font-[family-name:var(--font-geist-mono)] text-[11px] font-semibold uppercase tracking-[0.1em] text-white hover:bg-neutral-800 transition-colors dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200"
        >
          + Nouvelle demande
        </Link>
      </div>
      <p className="text-sm text-neutral-500 mb-8">
        Réparation, nettoyage et suivi de vos montres.
      </p>

      {atelierPreview && error ? (
        <p role="alert" className="border border-neutral-200 p-5 text-sm dark:border-neutral-700">Impossible de charger vos demandes. Réessayez ultérieurement.</p>
      ) : requests.length === 0 ? (
        <div className="mt-4 border border-dashed border-neutral-200 bg-white py-16 px-6 text-center dark:border-neutral-700 dark:bg-neutral-900">
          <p className="text-neutral-500 text-sm dark:text-neutral-400">
            Aucune demande de service pour le moment.
          </p>
          <Link
            href={`/${locale}/espace-client/demandes-de-service/nouvelle`}
            className="mt-4 inline-block font-[family-name:var(--font-geist-mono)] text-[11px] uppercase tracking-[0.1em] text-neutral-800 transition-colors hover:text-black dark:text-neutral-200 dark:hover:text-white"
          >
            Créer votre première demande
          </Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {requests.map((req) => {
            const watchLabel =
              req.watch_description ||
              req.watch_file?.product?.name ||
              req.watch_file?.reference ||
              ''

            const displayStatus = atelierPreview ? req.review_status ?? req.status : req.status
            const response = atelierPreview ? req.review_response || req.admin_response : req.admin_response
            return (
              <li
                key={req.documentId}
                className="border border-neutral-200 bg-white p-5 shadow-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                      {TYPE_LABELS[req.type] ?? req.type}
                    </p>
                    {watchLabel && (
                      <p className="mt-0.5 text-xs text-neutral-400 truncate dark:text-neutral-500">
                        {watchLabel}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-neutral-400 dark:text-neutral-500">
                      {new Date(req.createdAt).toLocaleDateString('fr-FR', {
                        day: 'numeric',
                        month: 'long',
                        year: 'numeric',
                      })}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${(atelierPreview ? REQUEST_STATUS_COLORS : STATUS_COLORS)[displayStatus] ?? 'bg-stone-100 text-stone-600'}`}
                  >
                    {(atelierPreview ? REQUEST_STATUS_LABELS : STATUS_LABELS)[displayStatus] ?? displayStatus}
                  </span>
                </div>

                {response && (
                  <div className="mt-3 rounded-lg bg-amber-50 border border-amber-100 px-4 py-3 dark:bg-amber-950 dark:border-amber-800">
                    <p className="text-xs font-medium text-amber-900 mb-1 dark:text-amber-300">
                      Réponse de l&apos;atelier :
                    </p>
                    <p className="text-sm text-amber-800 dark:text-amber-400">
                      {response}
                    </p>
                  </div>
                )}
                {atelierPreview && req.review_status === 'accepted' && <p className="mt-3 text-sm text-neutral-500">Attendez les conditions de prise en charge et les instructions avant tout envoi.</p>}
                {atelierPreview && (req.customer_watch || req.atelier_photo_count) && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                  {req.customer_watch && <AtelierUnreadBadge requestId={req.documentId} />}
                  <Link href={`/${locale}/espace-client/demandes-de-service/${req.documentId}`}
                    className="inline-flex border border-neutral-400 px-3 py-2 text-sm hover:border-black dark:border-neutral-600">
                    {req.customer_watch ? 'Voir la demande et les messages' : 'Voir la demande et les photos'}
                  </Link>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
