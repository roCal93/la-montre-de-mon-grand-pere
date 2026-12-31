import { MAX_PHOTO_BYTES, MAX_PHOTO_EDGE } from './photos'

/** Downsample on the device so eight images fit within the request body limit. */
export async function compressPhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.size > 20 * 1024 * 1024 || file.size === 0) {
    throw new Error('Choisissez une image (20 Mo maximum, pas de SVG).')
  }
  let bitmap: ImageBitmap | null = null
  let source: ImageBitmap | HTMLImageElement
  try {
    bitmap = await createImageBitmap(file)
    source = bitmap
  } catch {
    // Older mobile browsers can sometimes decode the file through an image
    // element even when createImageBitmap cannot. data: is allowed by our CSP.
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Image non lisible.'))
        reader.onerror = () => reject(new Error('Image non lisible.'))
        reader.readAsDataURL(file)
      })
      const image = new Image()
      image.src = dataUrl
      await image.decode()
      source = image
    } catch {
      throw new Error('Format non lisible. Essayez une photo JPEG, PNG ou WebP.')
    }
  }
  try {
    const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width
    const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx || !width || !height) throw new Error('Image non lisible.')
    for (const edge of [MAX_PHOTO_EDGE, 1280, 960]) {
      const ratio = Math.min(1, edge / Math.max(width, height))
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.88, 0.78, 0.66, 0.55]) {
        const data = canvas.toDataURL('image/jpeg', quality)
        const prefix = 'data:image/jpeg;base64,'
        if (!data.startsWith(prefix)) break
        const base64 = data.slice(prefix.length)
        if (base64.length <= Math.floor(MAX_PHOTO_BYTES / 3) * 4) return base64
      }
    }
    throw new Error('Photo trop détaillée pour être envoyée. Essayez une autre image.')
  } finally {
    bitmap?.close()
  }
}
