'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import type { UnreadSummary } from '@/lib/atelier/thread'

type State = { summary: UnreadSummary | null; refresh: () => void }
const Context = createContext<State>({ summary: null, refresh: () => {} })

export function AtelierUnreadProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const pathname = usePathname()
  const [summary, setSummary] = useState<UnreadSummary | null>(null)
  const current = useRef<AbortController | null>(null)
  const refresh = useCallback(() => {
    if (!enabled || document.visibilityState !== 'visible') return
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    void (async () => {
      try {
        const response = await fetch('/api/atelier/messages/unread', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) throw new Error('Compteurs indisponibles')
        const payload = await response.json() as { data?: UnreadSummary }
        if (!payload.data || !Number.isSafeInteger(payload.data.total) || payload.data.total < 0 ||
            !payload.data.byRequest || typeof payload.data.byRequest !== 'object') throw new Error('Compteurs invalides')
        if (!controller.signal.aborted) setSummary(payload.data)
      } catch {
        if (!controller.signal.aborted) setSummary(null)
      }
    })()
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      current.current?.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, pathname, refresh])

  return <Context.Provider value={{ summary: enabled ? summary : null, refresh }}>{children}</Context.Provider>
}

export function useAtelierUnread() { return useContext(Context) }

export function AtelierUnreadBadge({ requestId, compact = false }: { requestId?: string; compact?: boolean }) {
  const { summary } = useAtelierUnread()
  const count = requestId ? summary?.byRequest[requestId] : summary?.total
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) return null
  const label = `${count} message${count > 1 ? 's' : ''} non lu${count > 1 ? 's' : ''}`
  return (
    <span className="relative z-10 inline-flex shrink-0 items-center rounded-full bg-red-700 px-2 py-1 text-xs font-semibold leading-none text-white dark:bg-red-800"
      aria-label={label} title={label}>{compact ? (count > 99 ? '99+' : count) : label}</span>
  )
}
