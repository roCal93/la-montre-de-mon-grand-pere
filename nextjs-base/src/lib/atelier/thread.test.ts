import { describe, expect, it } from 'vitest'
import { mergeThreadEntries, messageAttempt, type ThreadEntry } from './thread'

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
