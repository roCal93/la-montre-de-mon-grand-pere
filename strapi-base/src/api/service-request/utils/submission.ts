export const REQUEST_TYPES = ['retour_garantie', 'reparation', 'nettoyage', 'autre'] as const
export const REQUEST_STATUSES = ['pending', 'in_progress', 'quote_sent', 'accepted', 'completed', 'cancelled'] as const
type RequestType = (typeof REQUEST_TYPES)[number]

const WATCH_FIELDS = {
  marque: 120,
  modele: 160,
  referencePiece: 120,
  mouvement: 120,
  calibre: 120,
} as const
type WatchDetails = Partial<Record<keyof typeof WATCH_FIELDS, string>>
type BaseSubmission = { type: RequestType; description: string }
export type Submission = BaseSubmission & (
  | { kind: 'legacy'; watchFileDocumentId: string }
  | { kind: 'new'; submissionId: string; watch: WatchDetails }
  | { kind: 'existing'; submissionId: string; customerWatchDocumentId: string }
)
type Result = { data: Submission } | { error: string }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isDocumentId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9]{24}$/.test(value)
}

function legacyDocumentId(value: unknown): string | undefined {
  if (isDocumentId(value)) return value
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.connect) || value.connect.length !== 1) return
  const item: unknown = value.connect[0]
  if (isDocumentId(item)) return item
  if (isRecord(item) && Object.keys(item).length === 1 && isDocumentId(item.documentId)) return item.documentId
}

function present(value: unknown) {
  return value !== null && value !== undefined
}

export function parseSubmission(input: unknown): Result {
  if (!isRecord(input)) return { error: 'Données de demande invalides' }

  const allowed = new Set(['type', 'description', 'watch_description', 'watch_file', 'new_watch', 'customer_watch_document_id', 'submission_id'])
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    return { error: 'Champ de demande non autorisé' }
  }

  const type = input.type
  if (typeof type !== 'string' || !REQUEST_TYPES.includes(type as RequestType)) {
    return { error: 'Type de prestation invalide' }
  }

  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (description.length < 10 || description.length > 2000) {
    return { error: 'La description doit contenir entre 10 et 2000 caractères' }
  }

  const count = [input.watch_file, input.new_watch, input.customer_watch_document_id].filter(present).length
  if (count !== 1) return { error: 'Choisir exactement une montre' }
  const base = { type: type as RequestType, description }

  if (present(input.watch_file)) {
    const watchFileDocumentId = legacyDocumentId(input.watch_file)
    if (!watchFileDocumentId) return { error: 'Dossier montre invalide' }
    return { data: { ...base, kind: 'legacy', watchFileDocumentId } }
  }

  const submissionId = input.submission_id
  if (typeof submissionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(submissionId)) {
    return { error: 'Identifiant de soumission invalide' }
  }

  if (present(input.customer_watch_document_id)) {
    if (!isDocumentId(input.customer_watch_document_id)) return { error: 'Fiche montre invalide' }
    return { data: { ...base, kind: 'existing', submissionId: submissionId.toLowerCase(), customerWatchDocumentId: input.customer_watch_document_id } }
  }

  if (type === 'retour_garantie') return { error: 'Un retour sous garantie nécessite une montre déjà connue' }
  if (!isRecord(input.new_watch)) return { error: 'Identification de la montre invalide' }
  if (Object.keys(input.new_watch).some((key) => !Object.prototype.hasOwnProperty.call(WATCH_FIELDS, key))) {
    return { error: 'Champ montre non autorisé' }
  }

  const watch: WatchDetails = {}
  for (const field of Object.keys(WATCH_FIELDS) as Array<keyof typeof WATCH_FIELDS>) {
    const value = input.new_watch[field]
    if (!present(value)) continue
    if (typeof value !== 'string' || value.trim().length > WATCH_FIELDS[field]) {
      return { error: 'Identification de la montre invalide' }
    }
    const trimmed = value.trim()
    if (trimmed) watch[field] = trimmed
  }
  return { data: { ...base, kind: 'new', submissionId: submissionId.toLowerCase(), watch } }
}

export function watchLabel(watch: WatchDetails): string {
  return [watch.marque, watch.modele, watch.referencePiece].filter(Boolean).join(' — ') || 'Montre à identifier'
}
