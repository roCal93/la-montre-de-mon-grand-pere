import sharp from 'sharp'
// Must match the bounded client upload contract (lib/atelier/photos.ts).
const MAX_PHOTO_EDGE = 1600
const MAX_STORED_PHOTO_BYTES = 384 * 1024

/** Decode and re-encode on the trusted server, removing EXIF and other metadata. */
export async function sanitizePhotos(photos: string[]): Promise<string[] | null> {
  const clean: string[] = []
  try {
    for (const photo of photos) {
      const bytes = Buffer.from(photo, 'base64')
      if (bytes.toString('base64') !== photo) return null
      const image = sharp(bytes, { limitInputPixels: MAX_PHOTO_EDGE * MAX_PHOTO_EDGE, failOn: 'warning' })
      const metadata = await image.metadata()
      if (metadata.format !== 'jpeg' || !metadata.width || !metadata.height ||
          metadata.width > MAX_PHOTO_EDGE || metadata.height > MAX_PHOTO_EDGE) return null
      let result = await image.rotate().jpeg({ quality: 86 }).toBuffer()
      if (result.length > MAX_STORED_PHOTO_BYTES) {
        result = await sharp(result).jpeg({ quality: 70 }).toBuffer()
      }
      if (result.length > MAX_STORED_PHOTO_BYTES) return null
      clean.push(result.toString('base64'))
    }
    return clean
  } catch {
    return null
  }
}
