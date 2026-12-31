import { MAX_PHOTOS } from '@/lib/atelier/photos'
import { isDocumentId } from '@/lib/atelier/request'

export function AtelierPhotoGallery({ requestId, count }: { requestId: string; count?: number | null }) {
  if (!isDocumentId(requestId) || typeof count !== 'number' || !Number.isInteger(count) || count < 2 || count > MAX_PHOTOS) return null
  return (
    <section className="mt-6 border border-neutral-200 p-5 dark:border-neutral-700">
      <h2 className="text-lg font-semibold">Photos de la demande</h2>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Array.from({ length: count }, (_, position) => {
          const label = position === 0 ? 'Face avant' : position === 1 ? 'Fond de boîte' : `Détail ${position - 1}`
          const src = `/api/atelier/requests/${requestId}/photos/${position}`
          return (
            <a key={position} href={src} target="_blank" rel="noopener noreferrer" className="block min-w-0 border border-neutral-200 p-2 dark:border-neutral-700">
              {/* Must bypass Next Image's shared optimization cache. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={label} loading="lazy" className="aspect-[4/3] w-full object-contain bg-neutral-50 dark:bg-neutral-800" />
              <p className="mt-2 text-sm">{label}</p>
              <p className="text-xs text-neutral-500">Agrandir</p>
            </a>
          )
        })}
      </div>
    </section>
  )
}
