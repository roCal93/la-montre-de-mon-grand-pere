'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { AtelierPhotoInputs } from '@/components/espace-client/AtelierPhotoInputs'
import { MAX_PHOTOS } from '@/lib/atelier/photos'
import {
  parseAtelierSubmission,
  privateWatchLabel,
  submissionAttempt,
  WATCH_FIELDS,
  type LegacyWatch,
  type PrivateWatch,
  type ServiceType,
} from '@/lib/atelier/request'

const TYPE_OPTIONS: Array<{ value: ServiceType; label: string }> = [
  { value: 'reparation', label: 'Réparation' },
  { value: 'nettoyage', label: 'Nettoyage / entretien' },
  { value: 'autre', label: 'Autre prestation' },
  { value: 'retour_garantie', label: 'Retour sous garantie' },
]
const WATCH_LABELS: Record<keyof typeof WATCH_FIELDS, string> = {
  marque: 'Marque',
  modele: 'Modèle',
  referencePiece: 'Référence de la montre',
  mouvement: 'Type de mouvement',
  calibre: 'Calibre',
}
const MOVEMENT_OPTIONS = [
  'Mécanique à remontage manuel',
  'Mécanique automatique',
  'Quartz',
  'Électrique / électronique',
  'Autre',
] as const

const inputClass = 'w-full min-w-0 border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-sm focus:border-black focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:text-white dark:focus:border-white'
const labelClass = 'mb-1.5 block text-sm font-medium text-neutral-700 dark:text-neutral-300'

interface Props {
  locale: string
  watchFiles: LegacyWatch[]
  privateWatches: PrivateWatch[]
  legacyUnavailable: boolean
  initialWatchId?: string
}

export function AtelierDemandeForm({ locale, watchFiles, privateWatches, legacyUnavailable, initialWatchId }: Props) {
  const router = useRouter()
  const listPath = `/${locale}/espace-client/demandes-de-service`
  const [selection, setSelection] = useState(
    initialWatchId && privateWatches.some(watch => watch.documentId === initialWatchId)
      ? `private:${initialWatchId}`
      : watchFiles.length || privateWatches.length ? '' : 'new',
  )
  const [type, setType] = useState<ServiceType>('reparation')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [photos, setPhotos] = useState<Array<string | null>>(() => Array(MAX_PHOTOS).fill(null))
  const [photosBusy, setPhotosBusy] = useState(false)
  const inFlight = useRef(false)
  const attempt = useRef<{ fingerprint: string; id: string } | null>(null)
  const newWatch = selection === 'new'

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || photosBusy) return
    setError(null)
    if (!photos[0] || !photos[1]) {
      setError('Ajoutez les deux photos obligatoires : face avant et fond de boîte.')
      return
    }
    const values = new FormData(event.currentTarget)
    const description = String(values.get('description') ?? '').trim()
    const base = { type, description, request_photos: photos.filter((photo): photo is string => !!photo) }

    let draft: unknown
    if (newWatch) {
      const new_watch = Object.fromEntries(
        Object.keys(WATCH_FIELDS).map(field => [field, String(values.get(field) ?? '').trim()]),
      )
      draft = { ...base, kind: 'new', new_watch }
    } else if (privateWatches.some(watch => selection === `private:${watch.documentId}`)) {
      draft = { ...base, kind: 'existing', customer_watch_document_id: selection.slice('private:'.length) }
    } else if (watchFiles.some(watch => selection === `legacy:${watch.documentId}`)) {
      draft = { ...base, kind: 'legacy', watch_file_document_id: selection.slice('legacy:'.length) }
    } else {
      setError('Veuillez choisir la montre concernée.')
      return
    }

    const unconfirmed = 'Impossible de confirmer l’envoi. Réessayez sans modifier votre demande.'
    inFlight.current = true
    setPending(true)
    let succeeded = false
    try {
      let payload = draft
      if (typeof draft === 'object' && draft !== null && 'kind' in draft) {
        attempt.current = submissionAttempt(attempt.current, draft, () => crypto.randomUUID())
        payload = { ...draft, submission_id: attempt.current.id }
      }
      const parsed = parseAtelierSubmission(payload)
      if (!parsed) {
        setError('Vérifiez les informations saisies. La description doit contenir entre 10 et 2000 caractères.')
        return
      }
      const response = await fetch('/api/atelier/service-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      })
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null
      if (!response.ok || result?.ok !== true) {
        setError(response.status >= 500 ? unconfirmed : result?.error ?? unconfirmed)
        return
      }
      succeeded = true
      router.push(listPath)
      router.refresh()
    } catch {
      setError(unconfirmed)
    } finally {
      if (!succeeded) {
        inFlight.current = false
        setPending(false)
      }
    }
  }

  return (
    <div className="max-w-3xl">
      <Link href={listPath} className="text-sm text-neutral-500 transition-colors hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white">
        ← Demandes de service
      </Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-[0.01em] text-neutral-900 dark:text-white">
        Nouvelle demande de service
      </h1>
      <p className="mb-6 mt-2 text-sm text-neutral-500 dark:text-neutral-400">
        Présentez votre montre et votre besoin. L’atelier examinera votre demande avant toute expédition.
      </p>
      <p className="mb-6 border-l-2 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
        Environnement de test : aucune réparation réelle, aucun paiement ni e-mail ne sera déclenché.
      </p>

      <form onSubmit={onSubmit} className="border border-neutral-200 bg-white p-5 sm:p-8 dark:border-neutral-700 dark:bg-neutral-900">
        <fieldset disabled={pending} className="min-w-0 space-y-8">
          <div>
            <h2 className="mb-4 text-lg font-medium text-neutral-900 dark:text-white">La montre</h2>
            <label className={labelClass} htmlFor="atelier-watch">Montre concernée</label>
            <select
              id="atelier-watch"
              className={inputClass}
              required
              value={selection}
              onChange={event => {
                setSelection(event.target.value)
                if (event.target.value === 'new' && type === 'retour_garantie') setType('reparation')
                setError(null)
              }}
            >
              <option value="" disabled>Choisir une montre</option>
              <option value="new">Présenter une nouvelle montre</option>
              {privateWatches.length > 0 && (
                <optgroup label="Mes montres Atelier">
                  {privateWatches.map(watch => (
                    <option key={watch.documentId} value={`private:${watch.documentId}`}>{privateWatchLabel(watch)} — fiche {watch.reference.slice(-8)}</option>
                  ))}
                </optgroup>
              )}
              {watchFiles.length > 0 && (
                <optgroup label="Mes dossiers existants">
                  {watchFiles.map(watch => (
                    <option key={watch.documentId} value={`legacy:${watch.documentId}`}>{watch.product?.name ?? 'Dossier'} — {watch.reference}</option>
                  ))}
                </optgroup>
              )}
            </select>
            {legacyUnavailable && (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Les dossiers historiques sont momentanément indisponibles.</p>
            )}
            {newWatch && (
              <div className="mt-5">
                <p className="mb-4 text-sm text-neutral-500 dark:text-neutral-400">
                  Renseignez les informations que vous connaissez. La fiche sera créée avec votre demande.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {(Object.keys(WATCH_FIELDS) as Array<keyof typeof WATCH_FIELDS>).map(field => (
                    <div key={field}>
                      <label className={labelClass} htmlFor={`atelier-${field}`}>{WATCH_LABELS[field]} <span className="font-normal text-neutral-400">(facultatif)</span></label>
                      {field === 'mouvement' ? (
                        <select id={`atelier-${field}`} name={field} className={inputClass} defaultValue="">
                          <option value="">Je ne sais pas</option>
                          {MOVEMENT_OPTIONS.map(movement => (
                            <option key={movement} value={movement}>{movement}</option>
                          ))}
                        </select>
                      ) : (
                        <input id={`atelier-${field}`} name={field} maxLength={WATCH_FIELDS[field]} className={inputClass} />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <fieldset className="min-w-0 border-t border-neutral-200 pt-6 dark:border-neutral-700">
            <legend className="px-0 text-lg font-medium text-neutral-900 dark:text-white">La prestation</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {TYPE_OPTIONS.filter(option => !newWatch || option.value !== 'retour_garantie').map(option => (
                <label key={option.value} className={`flex min-w-0 cursor-pointer items-center gap-3 border p-4 text-sm font-medium transition-colors dark:text-white ${type === option.value ? 'border-black bg-neutral-50 dark:border-white dark:bg-neutral-800' : 'border-neutral-200 hover:border-neutral-400 dark:border-neutral-700'}`}>
                  <input type="radio" name="type" value={option.value} checked={type === option.value} onChange={() => setType(option.value)} className="accent-black dark:accent-white" />
                  {option.label}
                </label>
              ))}
            </div>
            <label className={`mt-5 ${labelClass}`} htmlFor="atelier-description">Description de votre demande</label>
            <textarea
              id="atelier-description"
              name="description"
              required
              minLength={10}
              maxLength={2000}
              rows={6}
              placeholder="Décrivez la panne, l’état de la montre et vos attentes."
              className={`${inputClass} resize-y`}
              aria-describedby="atelier-description-help"
            />
            <p id="atelier-description-help" className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">10 à 2 000 caractères.</p>
          </fieldset>

          <AtelierPhotoInputs photos={photos} onChange={setPhotos} onBusyChange={setPhotosBusy} disabled={pending} />

          <div className="border-t border-neutral-200 pt-5 dark:border-neutral-700">
            {error && <p role="alert" className="mb-4 border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{error}</p>}
            <div className="flex flex-wrap items-center gap-4">
              <button type="submit" disabled={pending || photosBusy} className="border border-black bg-black px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-60 dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200">
                {pending ? 'Envoi en cours…' : 'Envoyer la demande'}
              </button>
              <Link href={listPath} className="text-sm text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white">Annuler</Link>
            </div>
          </div>
        </fieldset>
      </form>
    </div>
  )
}
