'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { mergeThreadEntries, messageAttempt, unreadMessageIds, type ThreadEntry, type ThreadPage } from '@/lib/atelier/thread'
import { useAtelierUnread } from './AtelierUnread'
import { REQUEST_STATUS_LABELS } from '@/lib/atelier/watch'

type Props = { requestId: string; professional?: boolean }

function formatMessageDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function AtelierThread({ requestId, professional = false }: Props) {
  const [entries, setEntries] = useState<ThreadEntry[]>([])
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const { refresh: refreshUnread } = useAtelierUnread()
  const [readError, setReadError] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const attempt = useRef<{ body: string; id: string } | null>(null)
  const submitting = useRef(false)
  const endpoint = `/api/atelier/requests/${requestId}/messages`

  const load = useCallback(async (before?: string, signal?: AbortSignal) => {
    setLoading(true)
    setLoadError(null)
    try {
      const response = await fetch(before ? `${endpoint}?before=${encodeURIComponent(before)}` : endpoint,
        { credentials: 'same-origin', cache: 'no-store', signal })
      const payload = await response.json().catch(() => null) as { data?: ThreadPage; error?: string } | null
      if (!response.ok || !payload?.data || !Array.isArray(payload.data.messages) || !Array.isArray(payload.data.decisions)) {
        if ([401, 403, 404].includes(response.status) && !signal?.aborted) {
          setLoaded(false)
          setEntries([])
          setNextBefore(null)
        }
        throw new Error(payload?.error ?? 'Impossible de charger la conversation.')
      }
      if (signal?.aborted) return
      const page = payload.data
      const incoming = [...page.messages, ...page.decisions]
      setEntries(previous => mergeThreadEntries(before ? previous : [], incoming))
      setNextBefore(page.nextBefore)
      setLoaded(true)
      setReadError(null)
    } catch (error) {
      if (!signal?.aborted) setLoadError(error instanceof Error ? error.message : 'Impossible de charger la conversation.')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [endpoint])

  useEffect(() => {
    const controller = new AbortController()
    void load(undefined, controller.signal)
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === requestId) void load(undefined, controller.signal)
    }
    window.addEventListener('atelier:quote-updated', refresh)
    return () => {
      controller.abort()
      window.removeEventListener('atelier:quote-updated', refresh)
    }
  }, [load, requestId])

  useEffect(() => {
    if (!loaded) return
    const ids = unreadMessageIds(entries)
    if (!ids.length) return
    const controller = new AbortController()
    let busy = false
    async function acknowledge() {
      if (busy || controller.signal.aborted || document.visibilityState !== 'visible') return
      busy = true
      try {
        const confirmed = new Set<string>()
        for (let i = 0; i < ids.length; i += 30) {
          const batch = ids.slice(i, i + 30)
          const response = await fetch(`${endpoint}/read`, {
            method: 'POST', credentials: 'same-origin', signal: controller.signal,
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: batch }),
          })
          const payload = await response.json().catch(() => null) as { data?: { readIds: string[] } } | null
          if (!response.ok || !Array.isArray(payload?.data?.readIds)) throw new Error('Lecture non confirmée.')
          for (const id of payload.data.readIds) if (batch.includes(id)) confirmed.add(id)
        }
        if (controller.signal.aborted) return
        if (confirmed.size > 0) {
          setEntries(previous => previous.map(entry => entry.kind === 'message' && confirmed.has(entry.id) ? { ...entry, unread: false } : entry))
          refreshUnread()
        }
        setReadError(confirmed.size === ids.length ? null : 'Certains messages restent non lus. Actualisez la conversation.')
      } catch {
        if (!controller.signal.aborted) setReadError('Lecture non confirmée. Actualisez la conversation.')
      } finally {
        busy = false
      }
    }
    void acknowledge()
    document.addEventListener('visibilitychange', acknowledge)
    return () => {
      controller.abort()
      document.removeEventListener('visibilitychange', acknowledge)
    }
  }, [loaded, entries, endpoint, refreshUnread])

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = body.trim()
    if (!trimmed || trimmed.length > 4000 || submitting.current || !loaded) return
    submitting.current = true
    setSending(true)
    setSendError(null)
    try {
      attempt.current = messageAttempt(attempt.current, trimmed, () => crypto.randomUUID())
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: trimmed, submissionId: attempt.current.id }),
      })
      const payload = await response.json().catch(() => null) as { data?: ThreadEntry; error?: string } | null
      if (!response.ok || !payload?.data) {
        throw new Error(payload?.error ?? 'Envoi non confirmé. Réessayez sans modifier le texte pour éviter un doublon.')
      }
      const sent = payload.data
      setEntries(previous => mergeThreadEntries(previous, [sent]))
      setBody('')
      attempt.current = null
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Envoi non confirmé. Réessayez.')
    } finally {
      submitting.current = false
      setSending(false)
    }
  }

  return (
    <section className="mt-8 border border-neutral-200 bg-white p-5 sm:p-6 dark:border-neutral-700 dark:bg-neutral-900" aria-labelledby="atelier-thread-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="atelier-thread-heading" className="text-lg font-semibold">Messagerie</h2>
        <button type="button" disabled={loading || sending} onClick={() => void load()}
          className="text-sm text-neutral-500 underline disabled:opacity-50 dark:text-neutral-400">Actualiser</button>
      </div>

      {readError && <p role="status" className="mt-4 text-sm text-amber-700 dark:text-amber-300">{readError}</p>}
      {loadError && <p role="alert" className="mt-4 border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError}</p>}
      {loading && !loaded && <p role="status" className="mt-5 text-sm text-neutral-500">Chargement des messages…</p>}
      {loaded && entries.length === 0 && <p className="mt-5 text-sm text-neutral-500">Aucun message pour le moment.</p>}
      {loaded && nextBefore && (
        <button type="button" disabled={loading || sending} onClick={() => void load(nextBefore)}
          className="mt-5 text-sm underline disabled:opacity-50">Charger les messages précédents</button>
      )}

      {entries.length > 0 && (
        <ol className="mt-5 space-y-4">
          {entries.map(entry => {
            const label = entry.mine ? 'Vous' : entry.author === 'professional' ? 'L’atelier' : 'Client'
            return (
              <li key={`${entry.kind}:${entry.id}`} className={`flex ${entry.mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`min-w-0 max-w-[95%] rounded-xl border px-4 py-3 sm:max-w-[85%] ${entry.mine
                  ? 'border-neutral-300 bg-neutral-100 dark:border-neutral-600 dark:bg-neutral-800'
                  : 'border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-950'}`}>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                    <span className="font-semibold text-neutral-700 dark:text-neutral-300">{label}</span>
                    <time dateTime={entry.createdAt}>{formatMessageDate(entry.createdAt)}</time>
                  </div>
                  {entry.kind === 'decision' && entry.decision && (
                    <p className="mt-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                      {REQUEST_STATUS_LABELS[entry.decision] ?? entry.decision}
                    </p>
                  )}
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-900 dark:text-neutral-100">{entry.body}</p>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <form onSubmit={send} className="mt-6 space-y-3 border-t border-neutral-200 pt-5 dark:border-neutral-700">
        <label htmlFor="atelier-message" className="block text-sm font-medium">{professional ? 'Message au client' : 'Message à l’atelier'}</label>
        <textarea id="atelier-message" value={body} onChange={event => setBody(event.target.value)}
          disabled={!loaded || sending} required maxLength={4000} rows={4}
          className="w-full border border-neutral-200 bg-neutral-50 p-3 text-sm dark:border-neutral-700 dark:bg-neutral-800"
          placeholder="Écrivez votre message…" />
        {sendError && <p role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-700">{sendError}</p>}
        <button type="submit" disabled={!loaded || !body.trim() || sending || loading}
          className="border border-black bg-black px-5 py-3 text-sm font-medium text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-black">
          {sending ? 'Envoi…' : 'Envoyer le message'}
        </button>
      </form>
    </section>
  )
}
