import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { scheduler, toSrsState, type Rating } from '@say-again/shared'
import type { StoredCard } from '../lib/storage/card'

// recordReview is story 12.1's seam and is unit-tested there; here we only need it to
// behave like the real thing (schedule, persist, return the state) without storage.
vi.mock('../lib/review/record-review', () => ({
  recordReview: vi.fn(async (card: StoredCard, rating: Rating, now: Date) =>
    scheduler.next(toSrsState(card), rating, now),
  ),
}))

// The analytics seam (DD-32) is mocked for the same reason the seam above is: importing
// the real one pulls in `wxt/storage`, whose `defineItem` fires a floating read at module
// scope, and this suite runs in a `node` environment with no `browser` global. That
// rejection happens inside WXT and is not ours to catch, so the module must simply not
// load. WHAT the store raises is another file's subject (SRS §4.19's review events).
vi.mock('../lib/analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import { recordReview } from '../lib/review/record-review'
import { useReviewStore, MAX_AGAIN_REPEATS } from './review'

const NOW = new Date('2026-07-24T12:00:00.000Z')

const card = (id: string, due = '2026-07-24T11:00:00.000Z'): StoredCard => ({
  id,
  platform: 'youtube',
  video_id: 'v',
  video_title: 'A video',
  video_url: 'u',
  phrase_text: `phrase ${id}`,
  timestamp_seconds: 12,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
  srs_due_at: due,
  srs_interval_days: 0,
  srs_ease: 2.5,
  srs_reps: 0,
  srs_reviewed_at: null,
})

const threeDue = [card('a'), card('b'), card('c')]

describe('review store — opening (AC-91, AC-41)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(recordReview).mockClear()
  })

  it('opens on the start screen with the due count when cards are due', () => {
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    expect(store.phase).toBe('start')
    expect(store.dueCount).toBe(3)
  })

  it('goes straight to "all caught up" when nothing is due, naming the next card', () => {
    const store = useReviewStore()
    store.openReview([card('a', '2026-07-25T00:00:00.000Z')], NOW)
    expect(store.phase).toBe('caughtUp')
    expect(store.dueCount).toBe(0)
    expect(store.nextDue).toBe('2026-07-25T00:00:00.000Z')
  })

  it('cannot start an empty session even if start() is called anyway', () => {
    const store = useReviewStore()
    store.start([card('a', '2026-07-25T00:00:00.000Z')], NOW)
    expect(store.phase).toBe('caughtUp')
    expect(store.queue).toHaveLength(0)
  })

  it('pre-fills the session size with the default, capped by the due count', () => {
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    expect(store.sessionSize).toBe(3) // default is 20; only 3 are due
    expect(store.maxSize).toBe(3)
  })

  it('clamps the stepper to [1, due]', () => {
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    store.setSize(99)
    expect(store.sessionSize).toBe(3)
    store.setSize(0)
    expect(store.sessionSize).toBe(1)
  })
})

describe('review store — the session (AC-92, AC-17, AC-43, AC-96)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(recordReview).mockClear()
  })

  const startSession = (cards = threeDue, size?: number) => {
    const store = useReviewStore()
    store.openReview(cards, NOW)
    if (size !== undefined) store.setSize(size)
    store.start(cards, NOW)
    return store
  }

  it('starts on the first due card, unrevealed, at position 1', () => {
    const store = startSession()
    expect(store.phase).toBe('card')
    expect(store.currentCard?.id).toBe('a')
    expect(store.revealed).toBe(false)
    expect(store.position).toBe(1)
    expect(store.sessionTotal).toBe(3)
  })

  it('takes exactly the chosen number of cards', () => {
    const store = startSession(threeDue, 2)
    expect(store.sessionTotal).toBe(2)
  })

  it('offers the four intervals for the current card, from the scheduler', () => {
    const store = startSession()
    expect(store.previews).toEqual(scheduler.preview(toSrsState(threeDue[0]), NOW))
  })

  it('reveals on demand and re-hides for the next card', async () => {
    const store = startSession()
    store.reveal()
    expect(store.revealed).toBe(true)
    await store.rate('good', NOW)
    expect(store.revealed).toBe(false)
  })

  it('writes the rating through recordReview and advances', async () => {
    const store = startSession()
    await store.rate('good', NOW)
    expect(recordReview).toHaveBeenCalledWith(threeDue[0], 'good', NOW)
    expect(store.currentCard?.id).toBe('b')
    expect(store.position).toBe(2)
  })

  it('brings an "Again" card back before the session ends, without lengthening it', async () => {
    const store = startSession()
    await store.rate('again', NOW)
    expect(store.sessionTotal).toBe(3) // still three DISTINCT cards
    expect(store.position).toBe(1) // nothing finished yet
    expect(store.queue.map((c) => c.id)).toEqual(['b', 'c', 'a'])
  })

  it('stops re-showing a card once the repeat cap is reached, so the session can end', async () => {
    const store = startSession([card('a')], 1)
    for (let i = 0; i <= MAX_AGAIN_REPEATS; i++) {
      if (store.phase !== 'card') break
      await store.rate('again', NOW)
    }
    expect(store.phase).toBe('summary')
    expect(store.reviewedCount).toBe(1)
  })

  it('ends on the summary after the last card, counting distinct cards', async () => {
    const store = startSession()
    await store.rate('good', NOW)
    await store.rate('easy', NOW)
    await store.rate('hard', NOW)
    expect(store.phase).toBe('summary')
    expect(store.reviewedCount).toBe(3)
  })

  it('tallies every rating given (a card answered Again then Good counts in both)', async () => {
    const store = startSession([card('a')], 1)
    await store.rate('again', NOW)
    await store.rate('good', NOW)
    expect(store.tally.again).toBe(1)
    expect(store.tally.good).toBe(1)
    // TWO ratings for ONE distinct card — the contrast the summary draws (AC-43).
    const ratingsGiven = Object.values(store.tally).reduce((sum, n) => sum + n, 0)
    expect(ratingsGiven).toBe(2)
    expect(store.reviewedCount).toBe(1) // one distinct card
  })

  it('carries the UPDATED state onto a card that comes back within the session', async () => {
    // The re-shown card must not be the stale pre-rating copy, or a second rating would
    // be computed from a schedule that no longer exists. (Its button captions stay the
    // learning steps — an "Again" puts the card back INTO learning, which is correct.)
    const store = startSession([card('a')], 1)
    await store.rate('again', NOW)
    expect(store.currentCard?.id).toBe('a')
    expect(store.currentCard?.srs_reviewed_at).toBe(NOW.toISOString())
    expect(store.currentCard?.srs_ease).toBeLessThan(2.5)
  })

  it('aborting ends the session and keeps what was already rated', async () => {
    const store = startSession()
    await store.rate('good', NOW)
    store.abort()
    expect(store.phase).toBe('closed')
    expect(store.open).toBe(false)
    expect(recordReview).toHaveBeenCalledTimes(1) // the rating stands, it is already written
    expect(store.tally.good).toBe(1)
  })

  it('ignores a rating when no session is running', async () => {
    const store = useReviewStore()
    await store.rate('good', NOW)
    expect(recordReview).not.toHaveBeenCalled()
  })
})
