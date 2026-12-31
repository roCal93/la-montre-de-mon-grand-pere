export const QUOTE_CATEGORIES = [
  { value: 'diagnostic', label: 'Diagnostic' },
  { value: 'transport', label: 'Transport aller-retour' },
  { value: 'labour', label: 'Main-d’œuvre' },
  { value: 'parts', label: 'Fournitures' },
  { value: 'other', label: 'Autre prestation' },
] as const
export type QuoteCategory = (typeof QUOTE_CATEGORIES)[number]['value']
export type QuoteLine = { category: QuoteCategory; label: string; quantity: number; unitCents: number }
export type QuoteStatus = 'sent' | 'accepted' | 'refused' | 'replaced' | 'expired'
export type Quote = {
  reference: string; version: number; status: QuoteStatus; currency: 'EUR'
  lines: QuoteLine[]; diagnosis: string; totalCents: number; forfaitCents: number; balanceCents: number
  sentAt: string; validUntil: string; decidedAt: string | null; decisionNote: string | null
}
export type QuoteWorkflow = {
  simulation: true; reference: string; status: string; workflowVersion: number
  receivedAt: string | null; forfaitCents: number | null; diagnosis: string | null; quotes: Quote[]
}
export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  sent: 'En attente de votre accord', accepted: 'Accepté', refused: 'Refusé', replaced: 'Remplacé', expired: 'Expiré',
}
export const INTERVENTION_STATUS_LABELS: Record<string, string> = {
  opened: 'Prise en charge ouverte', received: 'Réception simulée', diagnosis: 'Diagnostic effectué',
  awaiting_approval: 'Devis en attente de décision', in_progress: 'Travaux en cours (test)', awaiting_part: 'En attente de pièces (test)',
  quality_control: 'Contrôle qualité (test)',
  report_ready: 'Rapport disponible (test)', completed: 'Intervention clôturée (test)',
  return_pending: 'Devis refusé — retour à organiser',
}
export function formatEuros(cents: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(cents / 100)
}
/** Parse French or dot decimal notation without floating-point currency arithmetic. */
export function eurosToCents(input: string): number | null {
  const match = input.trim().match(/^(\d{1,6})(?:[,.](\d{1,2}))?$/)
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents >= 0 && cents <= 10000000 ? cents : null
}
export function centsInput(cents: number) {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
}
export function formatQuoteDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' :
    date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium', timeStyle: 'short' })
}
