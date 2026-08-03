// The one place a rating becomes durable (DD-26, FR40).
//
// Owned by story 12.1 on purpose: the session UI (12.2) only calls it and the sync
// engine (12.3) only flushes what it enqueues, so neither has to know the other's
// half of the write path.
import { fromSrsState, scheduler, toSrsState, type Rating, type SrsState } from '@say-again/shared'
import type { StoredCard } from '../storage/card'
import * as cardsRepo from '../storage/cards-repository'
import * as outbox from '../storage/outbox-repository'
import { trackError } from '../analytics/track'

/**
 * Apply one rating to one card: schedule it, write it locally, then queue the cloud
 * write. Local FIRST — the confirmation and the next card must never wait on the
 * network (NFR7), and the queued op is what makes an offline rating survive (AC-93).
 *
 * Enqueue failures are swallowed on purpose: the local schedule is already correct,
 * and losing the cloud write is recoverable (a later pass re-sends), whereas throwing
 * here would abort the session over a storage hiccup.
 */
export async function recordReview(
  card: StoredCard,
  rating: Rating,
  now: Date = new Date(),
): Promise<SrsState> {
  const next = scheduler.next(toSrsState(card), rating, now)
  await cardsRepo.update(card.id, fromSrsState(next))
  try {
    await outbox.enqueue({ kind: 'review', id: card.id, state: next })
  } catch (err) {
    console.warn('[SayAgain] outbox enqueue (review) failed', err)
    // SRS §4.19 (`error_occurred`). The rating is already durable locally, so the learner sees nothing wrong
    // — and that is exactly why this needs counting: their schedule will silently fail
    // to follow them to another device, and nobody will report it.
    trackError('outbox_enqueue_failed')
  }
  return next
}
