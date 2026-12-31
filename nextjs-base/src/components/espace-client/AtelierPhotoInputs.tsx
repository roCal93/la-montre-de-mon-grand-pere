'use client'

import { useRef, useState } from 'react'
import { compressPhoto } from '@/lib/atelier/compress-photo'
import { MAX_PHOTOS } from '@/lib/atelier/photos'

type Props = {
  photos: Array<string | null>
  onChange: (photos: Array<string | null>) => void
  onBusyChange: (busy: boolean) => void
  disabled?: boolean
}
export function AtelierPhotoInputs({ photos, onChange, onBusyChange, disabled }: Props) {
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const working = useRef(false)
  const [optionalSlots, setOptionalSlots] = useState(0)

  async function select(position: number, file: File | undefined) {
    if (!file || working.current || disabled) return
    working.current = true
    setBusy(position)
    onBusyChange(true)
    setError('')
    try {
      const content = await compressPhoto(file)
      const next = [...photos]
      next[position] = content
      onChange(next)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Impossible de préparer cette photo.')
    } finally {
      working.current = false
      setBusy(null)
      onBusyChange(false)
    }
  }

  return (
    <fieldset className="min-w-0 border-t border-neutral-200 pt-5 dark:border-neutral-700">
      <legend className="text-lg font-medium text-neutral-900 dark:text-white">Photos de la montre</legend>
      <p className="mb-4 text-sm text-neutral-500 dark:text-neutral-400">
        Prenez une photo nette du cadran et du fond fermé. Il est inutile d’ouvrir votre montre. Les photos restent privées.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 2 + optionalSlots }, (_, index) => {
          const label = index === 0 ? 'Face avant' : index === 1 ? 'Fond de boîte' : `Détail ${index - 1}`
          const photo = photos[index]
          return (
            <div key={index} className="min-w-0 border border-neutral-200 p-3 dark:border-neutral-700">
              <p className="mb-2 text-sm font-medium">{label} <span className="text-xs font-normal text-neutral-500">{index < 2 ? '(obligatoire)' : '(facultatif)'}</span></p>
              {photo ? (
                // Private local preview: never send this source through Next Image.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`data:image/jpeg;base64,${photo}`} alt={label} className="mb-3 aspect-[4/3] w-full object-contain bg-neutral-50 dark:bg-neutral-800" />
              ) : (
                <div className="mb-3 flex aspect-[4/3] items-center justify-center border border-dashed border-neutral-300 text-center text-xs text-neutral-500 dark:border-neutral-600">
                  {busy === index ? 'Compression…' : 'Aucune photo'}
                </div>
              )}
              <label className="block cursor-pointer border border-neutral-300 px-3 py-2 text-center text-sm hover:border-neutral-900 dark:border-neutral-600">
                {photo ? 'Remplacer' : 'Choisir une photo'}
                <input type="file" accept="image/*" className="sr-only" aria-label={`Photo : ${label}`} disabled={disabled || busy !== null}
                  onChange={event => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    void select(index, file)
                  }} />
              </label>
              {photo && (
                <button type="button" disabled={disabled || busy !== null} onClick={() => {
                  const next = [...photos]
                  next[index] = null
                  onChange(next)
                  setError('')
                }} className="mt-2 text-xs underline text-neutral-500">Supprimer</button>
              )}
            </div>
          )
        })}
      </div>
      {optionalSlots < MAX_PHOTOS - 2 && (
        <button type="button" disabled={disabled || busy !== null} onClick={() => setOptionalSlots(value => value + 1)}
          className="mt-4 border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-600">+ Ajouter une photo de détail</button>
      )}
      <p className="mt-3 text-xs text-neutral-500">{photos.filter(Boolean).length} / {MAX_PHOTOS} photos · Compression automatique</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <p role="status" className="sr-only">{busy !== null ? 'Préparation de la photo en cours' : ''}</p>
    </fieldset>
  )
}
