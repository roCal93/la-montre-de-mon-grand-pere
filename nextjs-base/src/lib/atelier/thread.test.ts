import { describe, expect, it } from 'vitest'
import { mergeThreadEntries, messageAttempt, unreadMessageIds, type ThreadEntry } from './thread'

const entry: ThreadEntry = { id: 'same', kind: 'message', author: 'customer', mine: true, body: 'Bonjour', createdAt: '2026-12-30T09:00:00Z' }

describe('Atelier thread UI helpers', () => {
  it('merges older pages and updates a retried entry without duplication', () => {
    const decision: ThreadEntry = { ...entry, kind: 'decision', author: 'professional', createdAt: '2026-12-29T09:00:00Z' }
    expect(mergeThreadEntries([entry], [decision, entry])).toEqual([decision, entry])
  })
  it('reuses the submission id until the message text changes', () => {
    const first = messageAttempt(null, 'Bonjour', () => 'first')
    expect(messageAttempt(first, 'Bonjour', () => 'unused')).toBe(first)
    expect(messageAttempt(first, 'Autre texte', () => 'second')).toEqual({ body: 'Autre texte', id: 'second' })
  })
})

it('marks only loaded incoming unread messages, not decisions, own messages or duplicates', () => {
  const entry: ThreadEntry = { id: 'a'.repeat(24), kind: 'message', author: 'professional', mine: false, body: 'test', createdAt: '2026-12-30T08:00:00Z', unread: true }
  expect(unreadMessageIds([entry, entry, { ...entry, id: 'b'.repeat(24), mine: true },
    { ...entry, id: 'c'.repeat(24), kind: 'decision' }, { ...entry, id: 'd'.repeat(24), unread: false },
    { ...entry, id: 'invalid' }])).toEqual([entry.id])
})
