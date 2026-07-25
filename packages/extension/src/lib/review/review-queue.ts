// The due queue (FR34, SRS §4.17 "The queue").
//
// Pure and derived from the card list the extension already holds — which is what
// makes the due count correct offline for free (DD-22). No storage, no network.
import { withSrsDefaults, type Card } from '@say-again/shared'

/**
 * Every card due at or before `now`, oldest-due first; ties broken by the older save
 * date so a backlog drains in the order it built up rather than in map order.
 */
export function dueCards<T extends Card>(cards: T[], now: Date): T[] {
  const nowIso = now.toISOString()
  return cards
    .filter((card) => withSrsDefaults(card).srs_due_at <= nowIso)
    .sort((a, b) => {
      const da = withSrsDefaults(a).srs_due_at
      const db = withSrsDefaults(b).srs_due_at
      if (da !== db) return da < db ? -1 : 1
      return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0
    })
}

/**
 * When the next card comes back, or null if nothing is scheduled ahead. Drives the
 * "all caught up" copy (AC-89) — a screen that says nothing about *when* would leave
 * the user with no reason to come back.
 */
export function nextDueAt(cards: Card[], now: Date): string | null {
  const nowIso = now.toISOString()
  let earliest: string | null = null
  for (const card of cards) {
    const due = withSrsDefaults(card).srs_due_at
    if (due <= nowIso) continue
    if (earliest === null || due < earliest) earliest = due
  }
  return earliest
}

/** The cards one session will actually walk through, clamped to [1, due.length]. */
export function takeSession<T>(due: T[], size: number): T[] {
  if (due.length === 0) return []
  const clamped = Math.max(1, Math.min(due.length, Math.floor(size) || 1))
  return due.slice(0, clamped)
}

/** The stepper's bounds and starting value for the start screen (AC-41). */
export function sessionSizeBounds(dueCount: number, preferred: number): { min: number; max: number; initial: number } {
  const max = Math.max(1, dueCount)
  return { min: 1, max, initial: Math.max(1, Math.min(max, preferred)) }
}
