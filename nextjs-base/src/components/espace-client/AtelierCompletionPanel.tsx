'use client'

import { useState } from 'react'
import { formatEuros, formatQuoteDate } from '@/lib/atelier/quote'

export type Completion = {
  reportId: string; report: string; reportAt: string; quoteVersion: number; balanceCents: number
  balanceStatus: 'not_required' | 'simulated_paid' | 'pending'; paidAt: string | null
  shipment: { carrier: string; tracking: string; sentAt: string; deliveredAt: string | null } | null
  closedAt: string | null
}

const field = 'w-full border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm dark:border-neutral-700 dark:bg-neutral-800'
const primary = 'border border-black bg-black px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-black'

export function AtelierCompletionPanel({ professional, status, canFinalize, completion, busy, onAction }: {
  professional: boolean; status: string; canFinalize: boolean; completion: Completion | null
  busy: boolean; onAction: (command: Record<string, unknown>) => void
}) {
  const [report, setReport] = useState('')
  const [confirmReport, setConfirmReport] = useState(false)
  const [confirmPayment, setConfirmPayment] = useState(false)
  const [carrier, setCarrier] = useState('')
  const [tracking, setTracking] = useState('')
  const [confirmReturn, setConfirmReturn] = useState(false)
  const [confirmDelivery, setConfirmDelivery] = useState(false)
  if (!completion && (!professional || status !== 'quality_control')) return null
  if (!completion) return (
    <section className="mt-5 space-y-3 border border-neutral-200 p-4 dark:border-neutral-700">
      <h4 className="font-semibold">Validation finale</h4>
      {!canFinalize ? <p className="text-sm text-neutral-500">Enregistrez au moins un contrôle conforme pendant cette phase. Tout contrôle non conforme doit être corrigé puis validé sous le même libellé. Les contrôles non réalisés restent documentés avec leur motif.</p> :
        <form className="space-y-3" onSubmit={event => {
          event.preventDefault()
          if (!busy && confirmReport && report.trim().length >= 3) onAction({ action: 'finalize', report, confirmSimulation: true })
        }}>
          <label className="block text-sm">Rapport final et recommandations au client
            <textarea className={field + ' mt-1'} rows={4} required minLength={3} maxLength={4000} value={report} onChange={event => setReport(event.target.value)} placeholder="Synthèse des travaux, résultats, limites des contrôles et conseils d’entretien." disabled={busy} />
          </label>
          <p className="text-xs text-neutral-500">Ce rapport est visible par le client. Sa validation fige le journal des travaux de cette intervention de test.</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmReport} onChange={event => setConfirmReport(event.target.checked)} disabled={busy} />Je confirme la validation finale simulée.</label>
          <button type="submit" className={primary} disabled={busy || !confirmReport || report.trim().length < 3}>Valider et publier le rapport de test</button>
        </form>}
    </section>
  )
  const paid = completion.balanceStatus !== 'pending'
  return (
    <section className="mt-5 space-y-5 border border-neutral-200 p-4 dark:border-neutral-700">
      <div>
        <h4 className="font-semibold">Rapport d’intervention</h4>
        <p className="mt-1 text-xs text-neutral-500">{formatQuoteDate(completion.reportAt)} · Devis version {completion.quoteVersion} · Simulation</p>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm">{completion.report}</p>
      </div>
      <div className="border-t border-neutral-200 pt-4 dark:border-neutral-700">
        <h4 className="font-semibold">Règlement du solde</h4>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{formatEuros(completion.balanceCents)}</span>
          <span className={paid ? 'text-green-700 dark:text-green-300' : 'text-amber-700 dark:text-amber-300'}>{completion.balanceStatus === 'not_required' ? 'Aucun paiement nécessaire' : paid ? 'Réglé (simulation)' : 'En attente du règlement (test)'}</span>
        </div>
        {completion.paidAt && <p className="mt-1 text-xs text-neutral-500">{formatQuoteDate(completion.paidAt)}</p>}
        {!professional && !paid && <form className="mt-3 space-y-3" onSubmit={event => {
          event.preventDefault()
          if (!busy && confirmPayment) onAction({ action: 'simulate_balance', reportId: completion.reportId, confirmSimulation: true })
        }}>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmPayment} onChange={event => setConfirmPayment(event.target.checked)} disabled={busy} />Je confirme le règlement fictif du solde. Aucun débit réel.</label>
          <button type="submit" className={primary} disabled={busy || !confirmPayment}>Simuler le règlement du solde</button>
        </form>}
      </div>
      <div className="border-t border-neutral-200 pt-4 dark:border-neutral-700">
        <h4 className="font-semibold">Retour de la montre</h4>
        {!paid ? <p className="mt-2 text-sm text-neutral-500">Le retour nécessite le règlement du solde.</p> : !completion.shipment ?
          professional ? <form className="mt-3 space-y-3" onSubmit={event => {
            event.preventDefault()
            if (!busy && confirmReturn && carrier.trim() && tracking.trim()) onAction({ action: 'simulate_return', carrier, tracking, confirmSimulation: true })
          }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">Transporteur fictif<input className={field + ' mt-1'} required maxLength={100} value={carrier} onChange={event => setCarrier(event.target.value)} disabled={busy} /></label>
              <label className="block text-sm">Numéro de suivi fictif<input className={field + ' mt-1'} required maxLength={150} value={tracking} onChange={event => setTracking(event.target.value)} disabled={busy} /></label>
            </div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmReturn} onChange={event => setConfirmReturn(event.target.checked)} disabled={busy} />Je confirme une expédition fictive, sans achat d’étiquette.</label>
            <button type="submit" className={primary} disabled={busy || !confirmReturn || !carrier.trim() || !tracking.trim()}>Simuler l’expédition retour</button>
          </form> : <p className="mt-2 text-sm text-neutral-500">L’atelier prépare le retour (test).</p> :
          <div className="mt-2 space-y-2 text-sm">
            <p className="break-words">{completion.shipment.carrier} · Suivi : {completion.shipment.tracking}</p>
            <p className="text-neutral-500">Expédition simulée le {formatQuoteDate(completion.shipment.sentAt)}</p>
            {completion.closedAt ? <p className="font-medium text-green-700 dark:text-green-300">Livraison confirmée et dossier clôturé le {formatQuoteDate(completion.closedAt)} (test).</p> :
              professional ? <form className="space-y-3" onSubmit={event => {
                event.preventDefault()
                if (!busy && confirmDelivery) onAction({ action: 'simulate_delivery', confirmSimulation: true })
              }}>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmDelivery} onChange={event => setConfirmDelivery(event.target.checked)} disabled={busy} />Je confirme la livraison fictive et la clôture du dossier.</label>
                <button type="submit" className={primary} disabled={busy || !confirmDelivery}>Simuler la livraison et clôturer</button>
              </form> : <p>En cours de livraison (test).</p>}
          </div>}
      </div>
    </section>
  )
}
