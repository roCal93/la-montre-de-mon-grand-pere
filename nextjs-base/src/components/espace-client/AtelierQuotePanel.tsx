'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { AtelierWorkPanel } from './AtelierWorkPanel'
import {
  centsInput, eurosToCents, formatEuros, formatQuoteDate, INTERVENTION_STATUS_LABELS,
  QUOTE_CATEGORIES, QUOTE_STATUS_LABELS, type Quote, type QuoteCategory, type QuoteLine, type QuoteWorkflow,
} from '@/lib/atelier/quote'

const field = 'w-full min-w-0 border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm focus:border-black focus:outline-none dark:border-neutral-600 dark:bg-neutral-800 dark:focus:border-white'
const primary = 'border border-black bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:border-white dark:bg-white dark:text-black'
const secondary = 'border border-neutral-300 px-4 py-2.5 text-sm hover:border-black disabled:opacity-50 dark:border-neutral-600 dark:hover:border-white'

type DraftLine = { key: number; category: QuoteCategory; label: string; quantity: string; price: string }
function initialLines(quote?: Quote): DraftLine[] {
  return quote ? quote.lines.map((line, key) => ({ key, category: line.category, label: line.label, quantity: String(line.quantity), price: centsInput(line.unitCents) })) : [
    { key: 0, category: 'diagnostic', label: 'Diagnostic horloger', quantity: '1', price: '' },
    { key: 1, category: 'transport', label: 'Transport aller-retour', quantity: '1', price: '' },
    { key: 2, category: 'labour', label: '', quantity: '1', price: '' },
  ]
}
function normalizedLines(lines: DraftLine[]): QuoteLine[] | null {
  const values: QuoteLine[] = []
  for (const line of lines) {
    const unitCents = eurosToCents(line.price)
    const quantity = Number(line.quantity)
    if (unitCents === null || !line.label.trim() || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) return null
    values.push({ category: line.category, label: line.label.trim(), quantity, unitCents })
  }
  return values
}

function QuoteComposer({ forfait, previous, busy, onCancel, onPublish }: {
  forfait: number; previous?: Quote; busy: boolean; onCancel?: () => void
  onPublish: (lines: QuoteLine[], validityDays: number) => void
}) {
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines(previous))
  const next = useRef(lines.length)
  const [validity, setValidity] = useState('30')
  const [error, setError] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const normalized = normalizedLines(lines)
  const total = normalized?.reduce((sum, line) => sum + line.quantity * line.unitCents, 0)
  const balance = total !== undefined && total >= forfait ? total - forfait : null
  const days = Number(validity)
  const valid = normalized && total !== undefined && total <= 10000000 && balance !== null &&
    Number.isInteger(days) && days >= 1 && days <= 90

  function update(key: number, patch: Partial<DraftLine>) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...patch } : line))
    setConfirmed(false)
    setError('')
  }

  return (
    <form className="mt-5 space-y-4 border-t border-neutral-200 pt-5 dark:border-neutral-700" onSubmit={event => {
      event.preventDefault()
      if (!valid || !normalized || !confirmed) { setError('Vérifiez les lignes, le forfait déduit et la confirmation.'); return }
      onPublish(normalized, days)
    }}>
      <h3 className="font-semibold">{previous ? `Préparer la version ${previous.version + 1}` : 'Préparer un devis'}</h3>
      <p className="text-sm text-neutral-500">
        Le total comprend le diagnostic et le transport aller-retour. S’ils sont compris dans une autre ligne, indiquez 0,00 € sur la ligne correspondante.
      </p>
      {previous && <p className="border-l-2 border-amber-500 p-2 text-sm text-amber-800 dark:text-amber-300">La publication rendra la version précédente non validable.</p>}
      <fieldset disabled={busy} className="space-y-3">
        {lines.map((line, index) => {
          const fixed = line.category === 'diagnostic' || line.category === 'transport'
          const value = eurosToCents(line.price)
          const lineTotal = value !== null && Number.isInteger(Number(line.quantity)) && Number(line.quantity) >= 1 && Number(line.quantity) <= 100 ? value * Number(line.quantity) : null
          return (
            <div key={line.key} className="grid gap-3 border border-neutral-200 p-3 sm:grid-cols-[minmax(0,1.8fr)_5rem_7rem] dark:border-neutral-700">
              <div className="space-y-2">
                {fixed ? <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300">{QUOTE_CATEGORIES.find(category => category.value === line.category)?.label}</p> :
                  <select aria-label={`Catégorie ligne ${index + 1}`} className={field} value={line.category} onChange={event => update(line.key, { category: event.target.value as QuoteCategory })}>
                    {QUOTE_CATEGORIES.filter(category => !['diagnostic', 'transport'].includes(category.value)).map(category => <option key={category.value} value={category.value}>{category.label}</option>)}
                  </select>}
                <input aria-label={`Libellé ligne ${index + 1}`} className={field} value={line.label} maxLength={150} required placeholder="Libellé de la prestation" onChange={event => update(line.key, { label: event.target.value })} />
              </div>
              <label className="space-y-1 text-xs text-neutral-500">Quantité
                <input className={field} type="number" min={1} max={100} step={1} required value={line.quantity} onChange={event => update(line.key, { quantity: event.target.value })} />
              </label>
              <label className="space-y-1 text-xs text-neutral-500">Prix unitaire (€)
                <input className={field} inputMode="decimal" required placeholder="0,00" value={line.price} onChange={event => update(line.key, { price: event.target.value })} />
              </label>
              <div className="flex items-center justify-between gap-2 sm:col-span-3">
                <p className="text-xs font-medium">Sous-total : {lineTotal === null ? '—' : formatEuros(lineTotal)}</p>
                {!fixed && <button type="button" className="text-xs text-neutral-500 underline" onClick={() => { setLines(current => current.filter(item => item.key !== line.key)); setConfirmed(false) }}>Supprimer la ligne</button>}
              </div>
            </div>
          )
        })}
        {lines.length < 20 && <button type="button" className={secondary} onClick={() => {
          const key = next.current++
          setLines(current => [...current, { key, category: 'labour', label: '', quantity: '1', price: '' }])
          setConfirmed(false)
        }}>+ Ajouter une ligne</button>}
        <label className="block max-w-48 text-sm">Validité (jours)
          <input type="number" min={1} max={90} required className={field + ' mt-1'} value={validity} onChange={event => { setValidity(event.target.value); setConfirmed(false) }} />
        </label>
        <dl className="space-y-2 bg-neutral-50 p-4 text-sm dark:bg-neutral-800">
          <div className="flex justify-between gap-4"><dt>Total de l’intervention</dt><dd className="font-medium">{total === undefined ? '—' : formatEuros(total)}</dd></div>
          <div className="flex justify-between gap-4"><dt>Forfait initial imputé (simulé)</dt><dd>− {formatEuros(forfait)}</dd></div>
          <div className="flex justify-between gap-4 border-t border-neutral-200 pt-2 font-semibold dark:border-neutral-700"><dt>Solde théorique</dt><dd>{balance === null ? '—' : formatEuros(balance)}</dd></div>
        </dl>
        {total !== undefined && total < forfait && <p className="text-sm text-red-700 dark:text-red-300">Le total doit couvrir le forfait. Un remboursement n’est pas encore géré dans ce parcours.</p>}
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1 accent-black" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          Je confirme les lignes, le total et l’envoi de cette version de test au client.
        </label>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={primary} disabled={busy || !valid || !confirmed}>{busy ? 'Publication…' : 'Publier le devis de test'}</button>
          {onCancel && <button type="button" className={secondary} onClick={onCancel}>Annuler le brouillon</button>}
        </div>
      </fieldset>
    </form>
  )
}

function QuoteDocument({ quote, professional }: { quote: Quote; professional: boolean }) {
  return (
    <div className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">Devis — version {quote.version}</h3>
          <p className="mt-1 break-all text-xs text-neutral-500">{quote.reference}</p>
          <p className="mt-1 text-xs text-neutral-500">Émis le {formatQuoteDate(quote.sentAt)} · Valable jusqu’au {formatQuoteDate(quote.validUntil)}</p>
        </div>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium dark:bg-neutral-800">
          {professional && quote.status === 'sent' ? 'En attente du client' : QUOTE_STATUS_LABELS[quote.status]}
        </span>
      </div>
      <div>
        <h4 className="text-sm font-semibold">Diagnostic</h4>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-neutral-700 dark:text-neutral-300">{quote.diagnosis}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[380px] text-left text-sm">
          <thead className="border-b border-neutral-200 text-xs text-neutral-500 dark:border-neutral-700">
            <tr><th className="pb-2 pr-2 font-medium">Prestation</th><th className="pb-2 text-right font-medium">Qté</th><th className="pb-2 pl-3 text-right font-medium">PU</th><th className="pb-2 pl-3 text-right font-medium">Total</th></tr>
          </thead>
          <tbody>{quote.lines.map((line, index) => (
            <tr key={index} className="border-b border-neutral-100 dark:border-neutral-800">
              <td className="py-2 pr-2 break-words"><span className="block text-xs text-neutral-500">{QUOTE_CATEGORIES.find(category => category.value === line.category)?.label}</span>{line.label}</td>
              <td className="text-right">{line.quantity}</td><td className="pl-3 text-right whitespace-nowrap">{formatEuros(line.unitCents)}</td><td className="pl-3 text-right whitespace-nowrap">{formatEuros(line.quantity * line.unitCents)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <dl className="space-y-2 bg-neutral-50 p-4 text-sm dark:bg-neutral-800">
        <div className="flex justify-between gap-3"><dt>Total, diagnostic et transport inclus</dt><dd className="font-medium">{formatEuros(quote.totalCents)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Forfait initial déduit (simulation)</dt><dd>− {formatEuros(quote.forfaitCents)}</dd></div>
        <div className="flex justify-between gap-3 border-t border-neutral-200 pt-2 font-semibold dark:border-neutral-700"><dt>Solde théorique</dt><dd>{formatEuros(quote.balanceCents)}</dd></div>
      </dl>
      {quote.decidedAt && <p className="text-xs text-neutral-500">Décision enregistrée le {formatQuoteDate(quote.decidedAt)}</p>}
      {quote.decisionNote && <p className="whitespace-pre-wrap break-words text-sm">Motif de refus : {quote.decisionNote}</p>}
    </div>
  )
}

function DecisionForm({ quote, busy, onDecide }: { quote: Quote; busy: boolean; onDecide: (action: 'accept' | 'refuse', reason: string) => void }) {
  const [choice, setChoice] = useState<'accept' | 'refuse' | ''>('')
  const [confirmed, setConfirmed] = useState(false)
  const [reason, setReason] = useState('')
  return (
    <form className="space-y-3 border-t border-neutral-200 p-4 dark:border-neutral-700" onSubmit={event => {
      event.preventDefault()
      if (choice && confirmed) onDecide(choice, reason)
    }}>
      <fieldset disabled={busy} className="space-y-3">
        <legend className="font-semibold">Votre décision</legend>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="quote-decision" checked={choice === 'accept'} onChange={() => { setChoice('accept'); setConfirmed(false) }} />Accepter</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="quote-decision" checked={choice === 'refuse'} onChange={() => { setChoice('refuse'); setConfirmed(false) }} />Refuser</label>
        </div>
        {choice === 'refuse' && <label className="block text-sm">Motif (facultatif)<textarea className={field + ' mt-1'} rows={3} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} /></label>}
        {choice && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          Je confirme {choice === 'accept' ? 'mon accord sur' : 'mon refus de'} la version {quote.version}, d’un total de {formatEuros(quote.totalCents)}. Ceci est une simulation sans engagement ni paiement réel.
        </label>}
        <button type="submit" className={primary} disabled={busy || !choice || !confirmed}>
          {busy ? 'Enregistrement…' : 'Enregistrer la décision de test'}
        </button>
      </fieldset>
    </form>
  )
}

export function AtelierQuotePanel({ requestId, professional = false }: { requestId: string; professional?: boolean }) {
  const router = useRouter()
  const endpoint = `/api/atelier/requests/${requestId}/quotes`
  const [data, setData] = useState<QuoteWorkflow | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [forfait, setForfait] = useState('')
  const [diagnosis, setDiagnosis] = useState('')
  const [confirmSimulation, setConfirmSimulation] = useState(false)
  const [composing, setComposing] = useState(false)
  const working = useRef(false)
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const result = await fetch(endpoint, { cache: 'no-store', credentials: 'same-origin', signal })
      const payload = await result.json().catch(() => null) as { data?: QuoteWorkflow; error?: string } | null
      if (signal?.aborted) return
      if (!result.ok || !payload?.data || !Array.isArray(payload.data.quotes)) throw new Error(payload?.error ?? 'Devis indisponible.')
      setData(payload.data)
      setDiagnosis(payload.data.diagnosis ?? '')
    } catch (issue) {
      if (!signal?.aborted) { setData(null); setError(issue instanceof Error ? issue.message : 'Devis indisponible.') }
    } finally { if (!signal?.aborted) setLoading(false) }
  }, [endpoint])
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function submit(command: Record<string, unknown>) {
    if (!data || working.current) return
    working.current = true
    setBusy(true)
    setError('')
    try {
      const result = await fetch(endpoint, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...command, expectedVersion: data.workflowVersion }),
      })
      const payload = await result.json().catch(() => null) as { data?: QuoteWorkflow; error?: string } | null
      if (!result.ok || !payload?.data || !Array.isArray(payload.data.quotes)) {
        throw new Error(payload?.error ?? 'Action non confirmée. Actualisez le dossier.')
      }
      setData(payload.data)
      setDiagnosis(payload.data.diagnosis ?? '')
      setComposing(false)
      router.refresh()
      window.dispatchEvent(new CustomEvent('atelier:quote-updated', { detail: requestId }))
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Action non confirmée.')
    } finally { working.current = false; setBusy(false) }
  }

  const updateWorkStatus = useCallback((status: string) => {
    setData(current => current && current.status !== status ? { ...current, status } : current)
  }, [])
  const latest = data?.quotes[0]
  const canPublish = Boolean(professional && data && data.forfaitCents !== null &&
    (data.status === 'diagnosis' || (data.status === 'awaiting_approval' && latest && ['sent', 'expired'].includes(latest.status))) && data.quotes.length < 20)
  return (
    <section className="mt-6 border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Intervention et devis</h2>
        <button type="button" disabled={busy || loading} onClick={() => void load()} className="text-sm text-neutral-500 underline disabled:opacity-50">Actualiser</button>
      </div>
      <p className="mt-2 border-l-2 border-amber-500 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
        Environnement de test : aucun paiement, envoi de montre ou travail réel. Les montants et la réception sont simulés.
      </p>
      {loading && <p role="status" className="mt-3 text-sm text-neutral-500">Chargement…</p>}
      {error && <p role="alert" className="mt-4 border border-red-200 p-3 text-sm text-red-700 dark:border-red-900 dark:text-red-300">{error}</p>}
      {data && !loading && (
        <>
          <p className="mt-4 text-sm font-medium">{INTERVENTION_STATUS_LABELS[data.status] ?? data.status}</p>
          <p className="mt-1 break-all text-xs text-neutral-500">{data.reference}</p>
          {data.receivedAt && <p className="mt-2 text-xs text-neutral-500">Réception de test le {formatQuoteDate(data.receivedAt)}</p>}
          {professional && data.status === 'opened' && (
            <form className="mt-5 space-y-3" onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault()
              const value = eurosToCents(forfait)
              if (value === null || !confirmSimulation) { setError('Renseignez le forfait fictif et confirmez la simulation.'); return }
              void submit({ action: 'simulate_reception', forfaitCents: value, confirmSimulation: true })
            }}>
              <p className="text-sm">Pour tester le parcours, simulez la réception d’une montre après l’accord initial et le transport. Le forfait fictif sera déduit du devis.</p>
              <label className="block max-w-64 text-sm">Forfait initial fictif (€)<input className={field + ' mt-1'} inputMode="decimal" placeholder="40,00" value={forfait} onChange={event => setForfait(event.target.value)} required disabled={busy} /></label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmSimulation} onChange={event => setConfirmSimulation(event.target.checked)} disabled={busy} />Je confirme que cette réception et ce forfait sont simulés.</label>
              <button type="submit" className={primary} disabled={busy || !confirmSimulation}>Simuler la réception</button>
            </form>
          )}
          {professional && (data.status === 'received' || (data.status === 'diagnosis' && !latest)) && (
            <form onSubmit={event => { event.preventDefault(); void submit({ action: 'diagnose', diagnosis }) }} className="mt-5 space-y-3">
              <label className="block text-sm font-medium">Diagnostic communiqué au client avec le devis
                <textarea className={field + ' mt-1'} rows={4} value={diagnosis} required minLength={3} maxLength={4000} onChange={event => setDiagnosis(event.target.value)} disabled={busy} />
              </label>
              <button type="submit" className={primary} disabled={busy || diagnosis.trim().length < 3 || (data.status === 'diagnosis' && diagnosis.trim() === data.diagnosis)}>Enregistrer le diagnostic</button>
            </form>
          )}
          {latest ? (
            <div className="mt-5 border border-neutral-200 dark:border-neutral-700">
              <QuoteDocument quote={latest} professional={professional} />
              {!professional && latest.status === 'sent' && data.status === 'awaiting_approval' &&
                <DecisionForm key={latest.version} quote={latest} busy={busy} onDecide={(action, reason) => {
                  void submit(action === 'accept' ? { action, quoteVersion: latest.version, confirmed: true } :
                    { action, quoteVersion: latest.version, reason })
                }} />}
              {latest.status === 'accepted' && <p className="border-t border-neutral-200 p-4 text-sm text-green-700 dark:border-neutral-700 dark:text-green-300">Accord enregistré : aucun paiement ou travail réel ne sera déclenché en staging.</p>}
              {latest.status === 'refused' && <p className="border-t border-neutral-200 p-4 text-sm dark:border-neutral-700">Aucune intervention autorisée. Retour à organiser dans le futur parcours logistique.</p>}
            </div>
          ) : !professional && <p className="mt-4 text-sm text-neutral-500">Aucun devis disponible pour cette demande pour le moment.</p>}
          {canPublish && !composing && <button type="button" className={primary + ' mt-4'} disabled={busy} onClick={() => setComposing(true)}>{latest ? 'Préparer une nouvelle version' : 'Créer un devis'}</button>}
          {canPublish && composing && (
            <QuoteComposer key={latest?.version ?? 0} forfait={data.forfaitCents!} previous={latest} busy={busy} onCancel={() => setComposing(false)}
              onPublish={(lines, validityDays) => void submit({ action: 'publish', lines, validityDays, replacesVersion: latest?.version ?? 0 })} />
          )}
          {latest?.status === 'accepted' && ['in_progress', 'awaiting_part', 'quality_control', 'report_ready', 'completed'].includes(data.status) && (
            <AtelierWorkPanel requestId={requestId} professional={professional} onStatus={updateWorkStatus} />
          )}
          {data.quotes.length > 1 && (
            <div className="mt-6 space-y-2">
              <h3 className="text-sm font-semibold">Historique des versions</h3>
              {data.quotes.slice(1).map(quote => (
                <details key={quote.version} className="border border-neutral-200 dark:border-neutral-700">
                  <summary className="cursor-pointer p-3 text-sm">Version {quote.version} · {QUOTE_STATUS_LABELS[quote.status]} · {formatEuros(quote.totalCents)}</summary>
                  <QuoteDocument quote={quote} professional={professional} />
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
