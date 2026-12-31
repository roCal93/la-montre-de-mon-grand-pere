import type { PrivateWatch } from './request'

export type AtelierWatch = PrivateWatch & {
  source: 'purchase' | 'service_request'
  createdAt?: string
}
export type AtelierRequest = {
  documentId: string
  type: string
  status: string
  description: string
  atelier_photo_count?: number | null
  admin_response?: string | null
  review_status?: string | null
  review_response?: string | null
  createdAt?: string
  updatedAt?: string
}
export type AtelierWatchDetail = AtelierWatch & { requests: AtelierRequest[] }

export const REQUEST_TYPE_LABELS: Record<string, string> = {
  retour_garantie: 'Retour sous garantie',
  reparation: 'Réparation',
  nettoyage: 'Nettoyage / entretien',
  autre: 'Autre prestation',
}

export const REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  submitted: 'À pré-évaluer',
  needs_info: 'Complément demandé',
  refused: 'Refusée',
  in_progress: 'En cours de traitement',
  quote_sent: 'Devis envoyé',
  accepted: 'Acceptée',
  completed: 'Terminée',
  cancelled: 'Annulée',
}

export const REQUEST_STATUS_COLORS: Record<string, string> = {
  submitted: 'bg-stone-100 text-stone-700 dark:bg-neutral-700 dark:text-neutral-200',
  needs_info: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  refused: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  pending: 'bg-stone-100 text-stone-700 dark:bg-neutral-700 dark:text-neutral-200',
  in_progress: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  quote_sent: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  accepted: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200',
  completed: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
}

export function formatAtelierDate(value?: string) {
  if (!value) return 'Date non renseignée'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date non renseignée' : date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
}
