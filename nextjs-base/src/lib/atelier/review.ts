export type ReviewStatus = 'submitted' | 'needs_info' | 'accepted' | 'refused' | 'cancelled'
export type ReviewState = { status: ReviewStatus; version: number; response: string | null; canReview: boolean }
export type ReviewEvent = { version: number; from_status: ReviewStatus; to_status: ReviewStatus; message: string; createdAt?: string }
export type InterventionSummary = { documentId: string; reference: string; status: string }
export const REVIEW_ACTIONS = [
  { value: 'request_info', label: 'Demander un complément', hint: 'Le client pourra consulter les précisions demandées dans son espace.' },
  { value: 'accept', label: 'Accepter', hint: 'Ouvre une intervention. Aucun envoi de montre ni paiement n’est autorisé à ce stade.' },
  { value: 'refuse', label: 'Refuser', hint: 'Clôture définitivement la pré-évaluation de cette demande.' },
] as const
export type ReviewAction = (typeof REVIEW_ACTIONS)[number]['value']
