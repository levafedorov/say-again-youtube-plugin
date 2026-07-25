import { describe, it, expect } from 'vitest'
import type { Card } from '@say-again/shared'
import { dueCards, nextDueAt, sessionSizeBounds, takeSession } from './review-queue'

const NOW = new Date('2026-07-24T12:00:00.000Z')

const card = (id: string, due: string, created = '2026-01-01T00:00:00.000Z'): Card => ({
  id,
  platform: 'youtube',
  video_id: 'v',
  video_title: 't',
  video_url: 'u',
  phrase_text: id,
  timestamp_seconds: 0,
  created_at: created,
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
  srs_due_at: due,
  srs_interval_days: 0,
  srs_ease: 2.5,
  srs_reps: 0,
  srs_reviewed_at: null,
})

describe('dueCards (FR34)', () => {
  it('includes cards due in the past and exactly now, excludes future ones', () => {
    const cards = [
      card('past', '2026-07-24T11:00:00.000Z'),
      card('exactly-now', NOW.toISOString()),
      card('future', '2026-07-24T13:00:00.000Z'),
    ]
    expect(dueCards(cards, NOW).map((c) => c.id)).toEqual(['past', 'exactly-now'])
  })

  it('orders oldest-due first so a backlog drains in the order it built up', () => {
    const cards = [
      card('b', '2026-07-24T10:00:00.000Z'),
      card('c', '2026-07-24T11:00:00.000Z'),
      card('a', '2026-07-20T10:00:00.000Z'),
    ]
    expect(dueCards(cards, NOW).map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('breaks a tie on the due moment by the older save date', () => {
    const same = '2026-07-24T10:00:00.000Z'
    const cards = [
      card('newer', same, '2026-06-01T00:00:00.000Z'),
      card('older', same, '2026-01-01T00:00:00.000Z'),
    ]
    expect(dueCards(cards, NOW).map((c) => c.id)).toEqual(['older', 'newer'])
  })

  it('treats a card with no SRS fields as due at its save moment (AC-91)', () => {
    const legacy = { ...card('legacy', '', '2026-01-01T00:00:00.000Z') } as Record<string, unknown>
    delete legacy.srs_due_at
    expect(dueCards([legacy as unknown as Card], NOW).map((c) => c.id)).toEqual(['legacy'])
  })

  it('returns an empty list when nothing is due', () => {
    expect(dueCards([card('a', '2026-08-01T00:00:00.000Z')], NOW)).toEqual([])
  })
})

describe('nextDueAt (AC-89)', () => {
  it('returns the earliest FUTURE due moment', () => {
    const cards = [
      card('soon', '2026-07-24T16:00:00.000Z'),
      card('later', '2026-07-30T00:00:00.000Z'),
      card('overdue', '2026-07-01T00:00:00.000Z'),
    ]
    expect(nextDueAt(cards, NOW)).toBe('2026-07-24T16:00:00.000Z')
  })

  it('returns null when every card is already due', () => {
    expect(nextDueAt([card('a', '2026-07-01T00:00:00.000Z')], NOW)).toBeNull()
  })

  it('returns null for an empty collection', () => {
    expect(nextDueAt([], NOW)).toBeNull()
  })
})

describe('takeSession + sessionSizeBounds (AC-41)', () => {
  const due = [card('a', '1'), card('b', '2'), card('c', '3')]

  it('takes exactly the requested number, in queue order', () => {
    expect(takeSession(due, 2).map((c) => c.id)).toEqual(['a', 'b'])
  })

  it('never takes more than are due, and never fewer than one', () => {
    expect(takeSession(due, 99)).toHaveLength(3)
    expect(takeSession(due, 0)).toHaveLength(1)
    expect(takeSession(due, -5)).toHaveLength(1)
  })

  it('returns nothing when nothing is due — an empty session cannot start', () => {
    expect(takeSession([], 10)).toEqual([])
  })

  it('clamps the stepper to [1, due] and starts at the default capped by the due count', () => {
    expect(sessionSizeBounds(3, 20)).toEqual({ min: 1, max: 3, initial: 3 })
    expect(sessionSizeBounds(50, 20)).toEqual({ min: 1, max: 50, initial: 20 })
    expect(sessionSizeBounds(0, 20)).toEqual({ min: 1, max: 1, initial: 1 })
  })
})
