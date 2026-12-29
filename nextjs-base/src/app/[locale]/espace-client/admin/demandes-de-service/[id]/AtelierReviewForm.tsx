'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { REVIEW_ACTIONS, type ReviewAction, type ReviewState } from '@/lib/atelier/review'

export function AtelierReviewForm({ id, review }: { id: string; review: ReviewState }) {
  const router = useRouter()
  const [action, setAction] = useState<ReviewAction | ''>('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [finished, setFinished] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const choices = REVIEW_ACTIONS.filter(option => review.status !== 'needs_info' || option.value !== 'request_info')
  const selected = choices.find(option => option.value === action)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || message.trim().length < 3 || saving || finished || conflict) return
    setError(null)
    setSaving(true)
    try {
      const res = await fetch(`/api/atelier/pro/requests/${id}/review`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, message: message.trim(), expectedVersion: review.version }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null
        setError(body?.error ?? 'Impossible d’enregistrer la décision.')
        setConflict(res.status === 409 || res.status >= 500)
        return
      }
      setFinished(true)
      router.refresh()
    } catch {
      setError('Réponse du serveur indisponible. Actualisez pour vérifier si la décision a été enregistrée.')
      setConflict(true)
    } finally {
      setSaving(false)
    }
  }

  if (!review.canReview) return null
  return (
    <form onSubmit={submit} className="mt-6 space-y-5">
      <fieldset disabled={saving || finished || conflict}>
        <legend className="mb-3 text-sm font-medium">Décision de pré-évaluation</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {choices.map(option => (
            <label key={option.value} className={`flex cursor-pointer items-start gap-2 border px-3 py-3 text-sm dark:border-neutral-700 ${action === option.value ? 'border-black bg-neutral-50 dark:border-white dark:bg-neutral-800' : 'border-neutral-200'}`}>
              <input type="radio" name="decision" value={option.value} checked={action === option.value}
                onChange={() => setAction(option.value)} className="mt-1" required />
              {option.label}
            </label>
          ))}
        </div>
        {selected && <p className="mt-3 text-sm text-neutral-500">{selected.hint}</p>}
        <label htmlFor="review-message" className="mt-5 block text-sm font-medium">Réponse visible par le client (obligatoire)</label>
        <textarea id="review-message" value={message} onChange={event => setMessage(event.target.value)}
          required minLength={3} maxLength={4000} rows={5}
          className="mt-2 w-full border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm dark:border-neutral-700 dark:bg-neutral-800" />
      </fieldset>
      {error && <p role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {finished && <p role="status" className="text-sm text-green-700">Décision enregistrée.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!selected || message.trim().length < 3 || saving || finished || conflict}
          className="border border-black bg-black px-5 py-3 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-black">
          {saving ? 'Enregistrement…' : 'Enregistrer la décision'}
        </button>
        {conflict && <button type="button" onClick={() => window.location.reload()} className="text-sm underline">Actualiser la demande</button>}
      </div>
      <p className="text-xs text-neutral-500">Mode staging : aucune notification e-mail envoyée.</p>
    </form>
  )
}
