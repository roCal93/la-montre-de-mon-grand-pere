'use client'

import { useRef, useState } from 'react'
import { compressPhoto } from '@/lib/atelier/compress-photo'
import type { Phase } from '@/lib/atelier/measurements'
import { WORK_PHOTO_PHASES } from '@/lib/atelier/photos'

const field = 'w-full min-w-0 border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-neutral-800 dark:focus:border-white'
const primary = 'border border-black bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:border-white dark:bg-white dark:text-black'
export type PhotoDraft = { phase: Phase; label: string; detail: string; shared: boolean; photo: string }

export function AtelierWorkPhotoForm({ quality, busy, onSave }: {
  quality: boolean; busy: boolean; onSave: (draft: PhotoDraft, after: () => void) => void
}) {
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>(quality ? 'after' : 'during')
  const [label, setLabel] = useState('')
  const [detail, setDetail] = useState('')
  const [shared, setShared] = useState(false)
  const [photo, setPhoto] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const currentPhase = phase === 'after' && !quality ? 'during' : phase

  async function select(file?: File) {
    if (!file || lock.current || busy) return
    lock.current = true
    setPreparing(true)
    setError('')
    try { setPhoto(await compressPhoto(file)) }
    catch (issue) { setPhoto(null); setError(issue instanceof Error ? issue.message : 'Photo indisponible.') }
    finally { lock.current = false; setPreparing(false) }
  }
  function reset() { setOpen(false); setLabel(''); setDetail(''); setPhoto(null); setShared(false); setError('') }

  return (
    <div className="mt-5 border border-neutral-200 p-4 dark:border-neutral-700">
      <button type="button" className="flex w-full items-center justify-between gap-3 text-left font-semibold" aria-expanded={open} disabled={busy || preparing} onClick={() => setOpen(current => !current)}>
        <span>Ajouter une photo des travaux</span><span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && <form className="mt-4 space-y-3" onSubmit={event => {
        event.preventDefault()
        if (!photo || !label.trim() || lock.current || busy) return
        onSave({ phase: currentPhase, label: label.trim(), detail: detail.trim(), photo, shared }, reset)
      }}>
        <fieldset disabled={busy || preparing} className="space-y-3">
          <label className="block text-sm">Phase
            <select className={field + ' mt-1'} value={currentPhase} onChange={event => setPhase(event.target.value as Phase)}>
              {Object.entries(WORK_PHOTO_PHASES).filter(([key]) => quality || key !== 'after').map(([key, value]) => <option key={key} value={key}>{value}</option>)}
            </select>
          </label>
          <label className="block text-sm">Libellé
            <input className={field + ' mt-1'} required maxLength={150} placeholder="Ex. Mouvement après nettoyage" value={label} onChange={event => setLabel(event.target.value)} />
          </label>
          <label className="block text-sm">Description (facultative)
            <textarea className={field + ' mt-1'} rows={3} maxLength={2000} value={detail} onChange={event => setDetail(event.target.value)} />
          </label>
          <div className="max-w-md">
            {photo && (
              // Local preview, never through an image optimization cache.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={'data:image/jpeg;base64,' + photo} alt="Aperçu de la photo" className="mb-2 aspect-[4/3] w-full bg-neutral-50 object-contain dark:bg-neutral-800" />
            )}
            <label className="block cursor-pointer border border-neutral-300 px-3 py-2 text-center text-sm hover:border-neutral-900 dark:border-neutral-600">
              {preparing ? 'Préparation…' : photo ? 'Remplacer la photo' : 'Choisir une photo'}
              <input aria-label="Photo de l’intervention" className="sr-only" type="file" accept="image/*" onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                void select(file)
              }} />
            </label>
            {photo && <button className="mt-2 text-xs underline" type="button" onClick={() => setPhoto(null)}>Retirer la photo</button>}
            <p className="mt-2 text-xs text-neutral-500">JPEG compressé automatiquement, stockage privé de test.</p>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={shared} onChange={event => setShared(event.target.checked)} />Partager cette photo et sa description avec le client.</label>
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
          <button type="submit" className={primary} disabled={busy || preparing || !photo || !label.trim()}>{busy ? 'Enregistrement…' : 'Enregistrer la photo de test'}</button>
        </fieldset>
      </form>}
    </div>
  )
}
