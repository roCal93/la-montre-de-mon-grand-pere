export type ThreadEntry = {
  id: string
  kind: 'message' | 'decision'
  author: 'customer' | 'professional'
  mine: boolean
  body: string
  createdAt: string
  decision?: string
  unread?: boolean
}
export type ThreadPage = {
  messages: ThreadEntry[]
  decisions: ThreadEntry[]
  nextBefore: string | null
}

/** Keep distinct entries even if two different models happen to have the same ID. */
export function mergeThreadEntries(current: ThreadEntry[], incoming: ThreadEntry[]) {
  const map = new Map<string, ThreadEntry>()
  for (const entry of [...current, ...incoming]) map.set(`${entry.kind}:${entry.id}`, entry)
  return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
}

export function messageAttempt(previous: { body: string; id: string } | null, body: string, newId: () => string) {
  return previous?.body === body ? previous : { body, id: newId() }
}

export type UnreadSummary = { total: number; byRequest: Record<string, number> }

// Only incoming, actually loaded messages are candidates. System decisions are not messages.
export function unreadMessageIds(entries: ThreadEntry[]) {
  return [...new Set(entries.filter(entry => entry.kind === 'message' && !entry.mine && entry.unread === true &&
    /^[A-Za-z0-9]{24}$/.test(entry.id)).map(entry => entry.id))]
}
