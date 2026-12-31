/** Bounded JPEG payload; no file IDs, external URLs, SVG or arbitrary metadata. */
export const MAX_PHOTOS = 8
export const MAX_PHOTO_BYTES = 320 * 1024
export const MAX_PHOTO_EDGE = 1600
export const MAX_STORED_PHOTO_BYTES = 384 * 1024
export const PHOTO_LABELS = ['Face avant', 'Fond de boîte'] as const

export function parseRequestPhotos(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_PHOTOS) return null
  const photos: string[] = []
  for (const photo of value) {
    // Limit before regex / decoding; clients send raw base64, not a data URL.
    if (typeof photo !== 'string' || photo.length < 16 ||
        photo.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 ||
        photo.length % 4 !== 0 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo)) return null
    const padding = photo.endsWith('==') ? 2 : photo.endsWith('=') ? 1 : 0
    if (photo.length / 4 * 3 - padding > MAX_PHOTO_BYTES) return null
    photos.push(photo)
  }
  return photos
}

/** Labels specific to photo documentation; storage phase keys remain unchanged. */
export const WORK_PHOTO_PHASES = { before: 'Réception', during: 'En travail', after: 'Finie' } as const
