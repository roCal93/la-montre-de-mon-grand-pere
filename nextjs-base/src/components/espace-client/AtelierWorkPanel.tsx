'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { formatQuoteDate, INTERVENTION_STATUS_LABELS } from '@/lib/atelier/quote'
import { AtelierMeasurementForm, MeasurementTable } from './AtelierMeasurementPanel'
import type { Measurements, Phase } from '@/lib/atelier/measurements'
import { WORK_PHOTO_PHASES } from '@/lib/atelier/photos'
import { AtelierWorkPhotoForm } from './AtelierWorkPhotoForm'
import { AtelierCompletionPanel, type Completion } from './AtelierCompletionPanel'

type Kind = 'operation' | 'part' | 'note' | 'control'
type Outcome = 'pass' | 'fail' | 'not_performed'
type Stage = 'in_progress' | 'awaiting_part' | 'quality_control' | 'report_ready' | 'completed'
type Entry = { id: string; kind: Kind | 'status' | 'measurement' | 'photo'; label: string; detail: string; recordedAt: string; shared?: boolean; outcome?: Outcome; measurements?: Measurements; photoPhase?: Phase }
type Journal = { status: Stage; simulation: true; workVersion?: number; canFinalize?: boolean; completion?: Completion | null; entries: Entry[] }
const labels: Record<Entry['kind'], string> = {
  operation: 'Opération effectuée', part: 'Pièce remplacée', note: 'Note interne', control: 'Contrôle qualité', status: 'Progression', measurement: 'Mesures chronométriques', photo: 'Photo des travaux',
}
const results: Record<Outcome, string> = { pass: 'Conforme', fail: 'Non conforme', not_performed: 'Non réalisé' }
const field = 'w-full min-w-0 border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-neutral-800 dark:focus:border-white'
const primary = 'border border-black bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:border-white dark:bg-white dark:text-black'
const secondary = 'border border-neutral-300 px-4 py-2.5 text-sm hover:border-black disabled:opacity-50 dark:border-neutral-600 dark:hover:border-white'

export function AtelierWorkPanel({ requestId, professional, onStatus }: {
  requestId: string; professional: boolean; onStatus: (status: Stage) => void
}) {
  const endpoint = '/api/atelier/requests/' + requestId + '/work'
  const [data, setData] = useState<Journal | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState<Kind>('operation')
  const [label, setLabel] = useState('')
  const [detail, setDetail] = useState('')
  const [shared, setShared] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | ''>('')
  const lock = useRef(false)
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(endpoint, { credentials: 'same-origin', cache: 'no-store', signal })
      const payload = await response.json().catch(() => null) as { data?: Journal; error?: string } | null
      if (signal?.aborted) return
      if (!response.ok || !payload?.data || !Array.isArray(payload.data.entries)) throw new Error(payload?.error ?? 'Journal indisponible.')
      setData(payload.data)
      onStatus(payload.data.status)
    } catch (issue) {
      if (!signal?.aborted) { setData(null); setError(issue instanceof Error ? issue.message : 'Journal indisponible.') }
    } finally { if (!signal?.aborted) setLoading(false) }
  }, [endpoint, onStatus])
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const reset = () => { setLabel(''); setDetail(''); setShared(false); setOutcome('') }
  async function submit(command: Record<string, unknown>, after?: () => void) {
    if (!data || lock.current || loading || (professional ? data.workVersion === undefined || command.action === 'simulate_balance' : command.action !== 'simulate_balance')) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...command, expectedVersion: professional ? data.workVersion : 0 }) })
      const payload = await response.json().catch(() => null) as { data?: Journal; error?: string } | null
      if (!response.ok || !payload?.data || !Array.isArray(payload.data.entries)) throw new Error(payload?.error ?? 'Action non confirmée. Actualisez.')
      setData(payload.data)
      onStatus(payload.data.status)
      after?.()
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Action non confirmée.')
    } finally { lock.current = false; setBusy(false) }
  }

  const allowed: Kind[] = data?.status === 'in_progress' ? ['operation', 'part', 'note'] :
    data?.status === 'quality_control' ? ['control', 'note'] : ['note']
  const activeKind = allowed.includes(kind) ? kind : allowed[0]
  const hasOperation = data?.entries.some(entry => ['operation', 'part'].includes(entry.kind))
  const full = (data?.workVersion ?? 0) >= 200
  return (
    <section className="mt-6 border-t border-neutral-200 pt-5 dark:border-neutral-700">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">Suivi des travaux</h3>
        <button type="button" className="text-sm text-neutral-500 underline disabled:opacity-50" onClick={() => void load()} disabled={loading || busy}>Actualiser</button>
      </div>
      {loading && <p role="status" className="mt-3 text-sm text-neutral-500">Chargement…</p>}
      {error && <p role="alert" className="mt-3 border border-red-200 p-3 text-sm text-red-700 dark:border-red-900 dark:text-red-300">{error}</p>}
      {data && !loading && <>
        <p className="mt-3 text-sm font-medium">{INTERVENTION_STATUS_LABELS[data.status]}</p>
        {professional && ['in_progress', 'awaiting_part', 'quality_control'].includes(data.status) && <>
          <p className="mt-2 text-xs text-neutral-500">Journal privé de test. N’enregistrez que des exemples fictifs. Le client voit uniquement les éléments explicitement partagés et les changements d’état.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {data.status === 'in_progress' ? <>
              <button type="button" className={secondary} disabled={busy || full} onClick={() => void submit({ action: 'transition', next: 'awaiting_part' }, reset)}>En attente de pièces</button>
              <button type="button" className={secondary} disabled={busy || full || !hasOperation} onClick={() => void submit({ action: 'transition', next: 'quality_control' }, reset)}>Passer au contrôle qualité</button>
            </> :
              <button type="button" className={secondary} disabled={busy || full} onClick={() => void submit({ action: 'transition', next: 'in_progress' }, reset)}>Reprendre les travaux</button>}
          </div>
          {data.status === 'in_progress' && !hasOperation && <p className="mt-2 text-xs text-neutral-500">Enregistrez une opération effectuée avant le contrôle qualité.</p>}
          {full ? <p className="mt-3 text-sm">Limite du journal de test atteinte.</p> :
            <form className="mt-5 space-y-3 border border-neutral-200 p-4 dark:border-neutral-700" onSubmit={event => {
              event.preventDefault()
              if (!label.trim() || !detail.trim() || (activeKind === 'control' && !outcome)) return
              void submit({ action: 'record', kind: activeKind, label, detail, shared: activeKind === 'note' ? false : shared,
                ...(activeKind === 'control' ? { outcome } : {}) }, reset)
            }}>
              <fieldset disabled={busy} className="space-y-3">
                <legend className="font-semibold">Ajouter au journal</legend>
                <label className="block text-sm">Catégorie
                  <select className={field + ' mt-1'} value={activeKind} onChange={event => { setKind(event.target.value as Kind); reset() }}>
                    {allowed.map(value => <option key={value} value={value}>{labels[value]}</option>)}
                  </select>
                </label>
                <label className="block text-sm">Libellé
                  <input className={field + ' mt-1'} required maxLength={150} value={label} onChange={event => setLabel(event.target.value)}
                    placeholder={activeKind === 'operation' ? 'Ex. Nettoyage du mouvement' : activeKind === 'part' ? 'Ex. Ressort de barillet' : activeKind === 'control' ? 'Ex. Contrôle du remontage' : 'Note réservée à l’atelier'} />
                </label>
                {activeKind === 'control' && <label className="block text-sm">Résultat du contrôle
                  <select className={field + ' mt-1'} required value={outcome} onChange={event => setOutcome(event.target.value as Outcome | '')}>
                    <option value="">Choisir un résultat</option>
                    {Object.entries(results).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </label>}
                <label className="block text-sm">{activeKind === 'part' ? 'Référence, quantité et observations' : activeKind === 'control' ? 'Conditions et résultat constaté (ou motif de non-réalisation)' : 'Description / résultat'}
                  <textarea className={field + ' mt-1'} rows={3} required maxLength={4000} value={detail} onChange={event => setDetail(event.target.value)} />
                </label>
                {activeKind !== 'note' ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={shared} onChange={event => setShared(event.target.checked)} />
                  Partager cet élément avec le client (sans informations internes, fournisseur ni coût d’achat).
                </label> : <p className="text-xs text-neutral-500">Cette note est exclusivement réservée à l’atelier.</p>}
                <button type="submit" className={primary} disabled={busy || !label.trim() || !detail.trim() || (activeKind === 'control' && !outcome)}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
              </fieldset>
            </form>}
          {!full && data.status !== 'awaiting_part' && <AtelierMeasurementForm quality={data.status === 'quality_control'} busy={busy}
            onSave={(measurements, shared, after) => void submit({ action: 'record_measurement', measurements, shared }, after)} />}
          {!full && data.status !== 'awaiting_part' && data.entries.filter(entry => entry.kind === 'photo').length < 16 &&
            <AtelierWorkPhotoForm quality={data.status === 'quality_control'} busy={busy} onSave={(draft, after) => void submit({ action: 'record_photo', ...draft }, after)} />}
          {data.entries.filter(entry => entry.kind === 'photo').length >= 16 && <p className="mt-3 text-xs text-neutral-500">Limite de 16 photos de test atteinte.</p>}
        </>}
        <AtelierCompletionPanel professional={professional} status={data.status} canFinalize={data.canFinalize === true}
          completion={data.completion ?? null} busy={busy} onAction={command => void submit(command)} />
        <div className="mt-5 space-y-3">
          <h4 className="font-semibold">Historique des travaux</h4>
          {!data.entries.length && <p className="text-sm text-neutral-500">{professional ? 'Aucun élément enregistré.' : 'Aucune opération ou contrôle partagé pour le moment.'}</p>}
          {data.entries.slice().reverse().map(entry => (
            <article key={entry.id} className="border border-neutral-200 p-4 dark:border-neutral-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-neutral-500">{labels[entry.kind]} · {formatQuoteDate(entry.recordedAt)}</p>
                {professional && <span className="rounded-full bg-neutral-100 px-2 py-1 text-xs dark:bg-neutral-800">{entry.shared ? 'Visible par le client' : 'Privé'}</span>}
              </div>
              <h5 className="mt-2 break-words text-sm font-semibold">{entry.label}</h5>
              {entry.outcome && <p className="mt-1 text-sm font-medium">{results[entry.outcome]}</p>}
              {entry.detail && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{entry.detail}</p>}
              {entry.measurements && <MeasurementTable value={entry.measurements} />}
              {entry.kind === 'photo' && <div className="mt-3 max-w-md">
                {entry.photoPhase && <p className="mb-2 text-xs text-neutral-500">{WORK_PHOTO_PHASES[entry.photoPhase]}</p>}
                <a href={endpoint + '/photos/' + entry.id} target="_blank" rel="noopener noreferrer" className="block border border-neutral-200 p-2 dark:border-neutral-700">
                  {/* Bypass the shared Next Image optimizer for authenticated photos. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={endpoint + '/photos/' + entry.id} alt={entry.label} loading="lazy" className="aspect-[4/3] w-full object-contain bg-neutral-50 dark:bg-neutral-800" />
                  <span className="mt-1 block text-xs text-neutral-500">Agrandir</span>
                </a>
              </div>}
            </article>
          ))}
        </div>
      </>}
    </section>
  )
}
