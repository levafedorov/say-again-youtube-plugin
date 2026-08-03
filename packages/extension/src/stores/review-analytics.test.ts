// What the review store TELLS THE WORLD a person did — SRS §4.19's four review events.
//
// Written from the acceptance criteria and the published seam only; the instrumentation
// itself was never read. Every assertion below is a sentence from the criteria turned
// into a question the store has to answer.
//
// The four numbers this file protects are the ones a wrong instrumentation makes
// *plausible but false*: a started count that includes people who only opened the start
// screen, an abandoned count that also contains every finished session, a
// `position_in_session` that describes the NEXT card, and a `tally` object that the
// property allowlist silently deletes on its way out.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { scheduler, toSrsState, EVENT_PROPS, type Rating } from '@say-again/shared'
import type { StoredCard } from '../lib/storage/card'

// Story 12.1's seam, mocked exactly as `review.test.ts` mocks it: behave like the real
// thing (schedule, return the state) without touching storage.
vi.mock('../lib/review/record-review', () => ({
  recordReview: vi.fn(async (card: StoredCard, rating: Rating, now: Date) =>
    scheduler.next(toSrsState(card), rating, now),
  ),
}))

// The analytics seam (DD-32). Mocked because the real module pulls in `wxt/storage`,
// whose `defineItem` fires a floating read at module scope under this `node` environment
// — and because it is the honest place to ask WHAT the store raised.
vi.mock('../lib/analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import { track, trackError } from '../lib/analytics/track'
import { useReviewStore } from './review'

const NOW = new Date('2026-07-24T12:00:00.000Z')

const card = (id: string, due: string): StoredCard => ({
  id,
  platform: 'youtube',
  video_id: 'v',
  video_title: 'A video',
  video_url: 'https://www.youtube.com/watch?v=v',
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

/** Three due cards, the oldest exactly three days overdue at NOW. */
const threeDue = [
  card('a', '2026-07-21T12:00:00.000Z'), // 3 days overdue — the most overdue
  card('b', '2026-07-24T11:00:00.000Z'), // an hour overdue
  card('c', '2026-07-23T12:00:00.000Z'), // a day overdue
]
const notDue = [card('z', '2026-07-25T00:00:00.000Z')]

/** The props of every event raised under this name, in order. */
function raised(name: string): Record<string, unknown>[] {
  return vi
    .mocked(track)
    .mock.calls.filter((call) => call[0] === name)
    .map((call) => (call[1] ?? {}) as Record<string, unknown>)
}

function names(): string[] {
  return vi.mocked(track).mock.calls.map((call) => call[0] as string)
}

describe('review analytics — a session that starts (SRS §4.19, `review_session_started`)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('says nothing when a person only opens the start screen', () => {
    // Opening the sheet is looking at the offer, not accepting it. If this fires here,
    // "started" counts curiosity and every later rate is measured against the wrong base.
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    expect(raised('review_session_started')).toHaveLength(0)
  })

  it('says a session started once the person actually starts it', () => {
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    store.start(threeDue, NOW)
    expect(raised('review_session_started')).toHaveLength(1)
  })

  it('says nothing at all when the sheet lands on "all caught up"', () => {
    // Nothing is due, so nobody reviewed anything — neither opening nor the start()
    // the sheet fires anyway may claim a session.
    const store = useReviewStore()
    store.openReview(notDue, NOW)
    store.start(notDue, NOW)
    expect(raised('review_session_started')).toHaveLength(0)
  })

  it('carries how many were due, how overdue the worst one was, and how many were taken', () => {
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    store.setSize(2)
    store.start(threeDue, NOW)

    expect(raised('review_session_started')[0]).toEqual({
      cards_overdue_count: 3,
      days_overdue: 3,
      session_size: 2,
    })
  })

  it('carries only the three properties the criterion names', () => {
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    store.start(threeDue, NOW)

    const props = raised('review_session_started')[0]!
    expect(Object.keys(props).sort()).toEqual([...EVENT_PROPS.review_session_started].sort())
  })

  // Added by the review of this branch. The criterion was amended on 2026-08-02 to settle
  // exactly this — "whole days, FLOORED: a card twelve hours late is 0, not 1" — and the
  // case above cannot see it, because a card three days late reads 3 under flooring,
  // rounding AND ceiling alike. It is the case that decides what the commonest value in
  // the whole dataset is: most people come back within the day, so under rounding-up the
  // entire distribution would sit on a floor of 1 and "came back the same day" would be
  // indistinguishable from "came back a day late".
  it('counts a card half a day late as NOT yet a day late', () => {
    const store = useReviewStore()
    const halfADayLate = [card('h', '2026-07-24T00:00:00.000Z')] // NOW is 12:00 the same day
    store.openReview(halfADayLate, NOW)
    store.start(halfADayLate, NOW)

    expect(raised('review_session_started')[0]!.days_overdue).toBe(0)
  })

  it('counts a card that came due seconds ago as zero, never a negative number', () => {
    const store = useReviewStore()
    const justDue = [card('j', '2026-07-24T11:59:30.000Z')]
    store.openReview(justDue, NOW)
    store.start(justDue, NOW)

    expect(raised('review_session_started')[0]!.days_overdue).toBe(0)
  })

  it('measures the MOST overdue card, not the one at the front of the list', () => {
    // The queue is sorted oldest-due first, so the head is the answer — but only because
    // it is sorted. Handed the same three cards in the reverse order, the number must not
    // move: a `days_overdue` that reported whichever card happened to be first would be
    // wrong on most real decks and right on the fixture above.
    const store = useReviewStore()
    const reversed = [...threeDue].reverse()
    store.openReview(reversed, NOW)
    store.start(reversed, NOW)

    expect(raised('review_session_started')[0]!.days_overdue).toBe(3)
  })
})

describe('review analytics — each rating (SRS §4.19, `review_card_rated`)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  const startSession = (cards = threeDue, size?: number) => {
    const store = useReviewStore()
    store.openReview(cards, NOW)
    if (size !== undefined) store.setSize(size)
    store.start(cards, NOW)
    return store
  }

  it('counts one rating per rating given, never two and never none', async () => {
    const store = startSession()
    await store.rate('good', NOW)
    expect(raised('review_card_rated')).toHaveLength(1)
    await store.rate('hard', NOW)
    expect(raised('review_card_rated')).toHaveLength(2)
  })

  it('says nothing when a rating arrives with no session running', async () => {
    const store = useReviewStore()
    await store.rate('good', NOW)
    expect(raised('review_card_rated')).toHaveLength(0)
  })

  it.each<Rating>(['again', 'hard', 'good', 'easy'])(
    'reports "%s" by its real name — the four the code has, not three',
    async (rating) => {
      const store = startSession()
      await store.rate(rating, NOW)
      expect(raised('review_card_rated')[0]!.rating).toBe(rating)
    },
  )

  it('numbers the card that was JUST rated, not the one that comes next', async () => {
    // The trap: reading `position` after the store has advanced reports the next card,
    // so the first card of every session is never counted and the last is counted twice.
    const store = startSession()
    expect(store.position).toBe(1)

    await store.rate('good', NOW)
    expect(store.position).toBe(2) // the store has moved on…
    expect(raised('review_card_rated')[0]!.position_in_session).toBe(1) // …the event has not

    await store.rate('good', NOW)
    expect(raised('review_card_rated')[1]!.position_in_session).toBe(2)
  })

  it('carries the schedule the rating PRODUCED, not the one it replaced', async () => {
    // A brand-new card rated Good comes back in one day at reps 1 (record-review.test.ts).
    const store = startSession()
    await store.rate('good', NOW)

    const props = raised('review_card_rated')[0]!
    expect(props.reps).toBe(1)
    expect(props.interval_days_after).toBe(1)
  })

  it('carries only the four properties the criterion names — no card id, no phrase', async () => {
    const store = startSession()
    await store.rate('good', NOW)

    const props = raised('review_card_rated')[0]!
    expect(Object.keys(props).sort()).toEqual([...EVENT_PROPS.review_card_rated].sort())
  })
})

describe('review analytics — a session that ends (SRS §4.19, `review_session_completed`)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  const startSession = (cards = threeDue, size?: number) => {
    const store = useReviewStore()
    store.openReview(cards, NOW)
    if (size !== undefined) store.setSize(size)
    store.start(cards, NOW)
    return store
  }

  const finishThree = async (store: ReturnType<typeof useReviewStore>) => {
    await store.rate('good', NOW)
    await store.rate('easy', NOW)
    await store.rate('hard', NOW)
  }

  it('says the session completed once the summary is reached', async () => {
    const store = startSession()
    await finishThree(store)
    expect(store.phase).toBe('summary')
    expect(raised('review_session_completed')).toHaveLength(1)
  })

  it('breaks the ratings down into FOUR FLAT NUMBERS, never a nested tally', async () => {
    // `AnalyticsValue` admits no objects, so `{ tally: {…} }` is dropped in full by the
    // allowlist and the summary reaches the vendor with no breakdown at all.
    const store = startSession()
    await finishThree(store)

    const props = raised('review_session_completed')[0]!
    expect(props).not.toHaveProperty('tally')
    expect(props.tally_again).toBe(0)
    expect(props.tally_hard).toBe(1)
    expect(props.tally_good).toBe(1)
    expect(props.tally_easy).toBe(1)
    expect(props.cards_rated).toBe(3)
  })

  it('carries only the five properties the criterion names', async () => {
    const store = startSession()
    await finishThree(store)

    const props = raised('review_session_completed')[0]!
    expect(Object.keys(props).sort()).toEqual([...EVENT_PROPS.review_session_completed].sort())
  })

  it('accounts for every rating given, including a card answered Again then Good', async () => {
    const store = startSession([card('a', '2026-07-21T12:00:00.000Z')], 1)
    await store.rate('again', NOW)
    await store.rate('good', NOW)
    expect(store.phase).toBe('summary')

    const props = raised('review_session_completed')[0]!
    expect(props.tally_again).toBe(1)
    expect(props.tally_good).toBe(1)
    const counted =
      (props.tally_again as number) +
      (props.tally_hard as number) +
      (props.tally_good as number) +
      (props.tally_easy as number)
    expect(counted).toBe(2) // two ratings were given; the breakdown must not lose one
  })
})

describe('review analytics — finished is not abandoned (SRS §4.19, `review_session_abandoned`)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  const startSession = (cards = threeDue) => {
    const store = useReviewStore()
    store.openReview(cards, NOW)
    store.start(cards, NOW)
    return store
  }

  const finishThree = async (store: ReturnType<typeof useReviewStore>) => {
    await store.rate('good', NOW)
    await store.rate('easy', NOW)
    await store.rate('hard', NOW)
  }

  it('closing the summary after finishing does not also count as abandoning', async () => {
    // THE defect this whole file exists for. The close button on the summary runs the
    // same teardown as "give up", so a naive instrumentation raises an abandon for EVERY
    // completed session — and then started ≈ completed ≈ abandoned, and all three lie.
    const store = startSession()
    await finishThree(store)
    store.abort()

    expect(raised('review_session_completed')).toHaveLength(1)
    expect(raised('review_session_abandoned')).toHaveLength(0)
  })

  it('the other door out of the summary does not count as abandoning either', async () => {
    const store = startSession()
    await finishThree(store)
    store.close()

    expect(raised('review_session_completed')).toHaveLength(1)
    expect(raised('review_session_abandoned')).toHaveLength(0)
  })

  it('giving up in the middle counts as abandoned and not as completed', async () => {
    const store = startSession()
    await store.rate('good', NOW)
    store.abort()

    expect(raised('review_session_abandoned')).toHaveLength(1)
    expect(raised('review_session_completed')).toHaveLength(0)
  })

  it('the abandoned event says how many were rated before the person gave up', async () => {
    const store = startSession()
    await store.rate('good', NOW)
    await store.rate('easy', NOW)
    store.abort()

    const props = raised('review_session_abandoned')[0]!
    expect(props.cards_rated).toBe(2)
    expect(Object.keys(props).sort()).toEqual([...EVENT_PROPS.review_session_abandoned].sort())
  })

  it('giving up before rating anything still counts once, with nothing rated', async () => {
    const store = startSession()
    store.abort()

    expect(raised('review_session_abandoned')).toHaveLength(1)
    expect(raised('review_session_abandoned')[0]!.cards_rated).toBe(0)
  })

  it('shutting the sheet twice does not abandon the same session twice', async () => {
    // A sheet can be closed by the button and by Esc in the same breath; one person
    // giving up once must not become two.
    const store = startSession()
    await store.rate('good', NOW)
    store.abort()
    store.abort()
    store.close()

    expect(raised('review_session_abandoned')).toHaveLength(1)
  })

  it('closing the start screen without starting counts as nothing at all', () => {
    // Nothing began, so there is nothing to abandon — and an abandon here would make
    // "people give up on review" a measure of people who merely looked at it.
    const store = useReviewStore()
    store.openReview(threeDue, NOW)
    store.abort()

    expect(raised('review_session_started')).toHaveLength(0)
    expect(raised('review_session_abandoned')).toHaveLength(0)
    expect(raised('review_session_completed')).toHaveLength(0)
  })

  it('closing "all caught up" counts as nothing at all', () => {
    const store = useReviewStore()
    store.openReview(notDue, NOW)
    store.abort()

    expect(names()).toEqual([])
  })

  it('never reports a review failure through the unbounded door', async () => {
    // `error_occurred` has a per-code budget behind `trackError`; a call site that
    // reaches for `track('error_occurred')` instead escapes it.
    const store = startSession()
    await store.rate('good', NOW)
    store.abort()

    expect(names()).not.toContain('error_occurred')
    expect(vi.mocked(trackError)).not.toHaveBeenCalled()
  })
})
