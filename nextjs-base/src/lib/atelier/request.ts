import { parseRequestPhotos } from './photos'

/** Contract for the staging Atelier form. No client-supplied Strapi relations. */
export const SERVICE_TYPES = [
  'retour_garantie', 'reparation', 'nettoyage', 'autre',
] as const
export type ServiceType = (typeof SERVICE_TYPES)[number]

export const WATCH_FIELDS = {
  marque: 120,
  modele: 160,
  referencePiece: 120,
  mouvement: 120,
  calibre: 120,
} as const
export type WatchDetails = Partial<Record<keyof typeof WATCH_FIELDS, string>>

export type PrivateWatch = WatchDetails & {
  documentId: string
  reference: string
}
export type LegacyWatch = {
  documentId: string
  reference: string
  product?: { name?: string } | null
}
type Base = { type: ServiceType; description: string; request_photos: string[]; submission_id: string }
export type AtelierSubmission = Base & (
  | { kind: 'legacy'; watch_file_document_id: string }
  | { kind: 'existing'; customer_watch_document_id: string; submission_id: string }
  | { kind: 'new'; new_watch: WatchDetails; submission_id: string }
)

export function isDocumentId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9]{24}$/.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function onlyKeys(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every(key => keys.includes(key))
}

export function parseAtelierSubmission(input: unknown): AtelierSubmission | null {
  if (!isRecord(input)) return null
  const type = input.type
  if (typeof type !== 'string' || !SERVICE_TYPES.includes(type as ServiceType)) return null
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (description.length < 10 || description.length > 2000) return null
  const request_photos = parseRequestPhotos(input.request_photos)
  if (!request_photos) return null
  const submissionId = input.submission_id
  if (typeof submissionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(submissionId)) return null
  const submission_id = submissionId.toLowerCase()
  const base = { type: type as ServiceType, description, request_photos, submission_id }
  const keys = ['kind', 'type', 'description', 'request_photos', 'submission_id']

  if (input.kind === 'legacy') {
    if (!onlyKeys(input, [...keys, 'watch_file_document_id']) || !isDocumentId(input.watch_file_document_id)) return null
    return { ...base, kind: 'legacy', watch_file_document_id: input.watch_file_document_id }
  }

  if (input.kind === 'existing') {
    if (!onlyKeys(input, [...keys, 'customer_watch_document_id']) || !isDocumentId(input.customer_watch_document_id)) return null
    return { ...base, kind: 'existing', customer_watch_document_id: input.customer_watch_document_id, submission_id }
  }

  if (input.kind !== 'new' || type === 'retour_garantie' || !onlyKeys(input, [...keys, 'new_watch']) || !isRecord(input.new_watch)) return null
  const details = input.new_watch
  if (!onlyKeys(details, Object.keys(WATCH_FIELDS))) return null
  const new_watch: WatchDetails = {}
  for (const field of Object.keys(WATCH_FIELDS) as Array<keyof typeof WATCH_FIELDS>) {
    if (!(field in details)) continue
    const value = details[field]
    if (typeof value !== 'string' || value.trim().length > WATCH_FIELDS[field]) return null
    if (value.trim()) new_watch[field] = value.trim()
  }
  return { ...base, kind: 'new', new_watch, submission_id }
}

export function toStrapiSubmission(input: AtelierSubmission) {
  const base = { type: input.type, description: input.description, request_photos: input.request_photos, submission_id: input.submission_id }
  switch (input.kind) {
    case 'legacy': return { ...base, watch_file: { connect: [{ documentId: input.watch_file_document_id }] } }
    case 'existing': return { ...base, customer_watch_document_id: input.customer_watch_document_id, submission_id: input.submission_id }
    case 'new': return { ...base, new_watch: input.new_watch, submission_id: input.submission_id }
  }
}

export function privateWatchesFromRequests(requests: Array<{ customer_watch?: PrivateWatch | null }>): PrivateWatch[] {
  const unique = new Map<string, PrivateWatch>()
  for (const { customer_watch: watch } of requests) {
    if (watch && isDocumentId(watch.documentId) && typeof watch.reference === 'string' && !unique.has(watch.documentId)) {
      const projected: PrivateWatch = { documentId: watch.documentId, reference: watch.reference }
      for (const field of Object.keys(WATCH_FIELDS) as Array<keyof typeof WATCH_FIELDS>) {
        if (typeof watch[field] === 'string') projected[field] = watch[field]
      }
      unique.set(watch.documentId, projected)
    }
  }
  return [...unique.values()]
}

export function privateWatchLabel(watch: PrivateWatch): string {
  return [watch.marque, watch.modele, watch.referencePiece].filter(Boolean).join(' — ') || 'Montre à identifier'
}

/** Keep the UUID for an unchanged payload when a response is lost. */
export function submissionAttempt(
  previous: { fingerprint: string; id: string } | null,
  draft: unknown,
  newId: () => string,
) {
  const fingerprint = JSON.stringify(draft)
  return previous?.fingerprint === fingerprint ? previous : { fingerprint, id: newId() }
}
