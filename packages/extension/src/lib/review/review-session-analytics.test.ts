// One whole review session, end to end, counted once — SRS §4.19's four review events.
//
// The store's own analytics are pinned in `stores/review-analytics.test.ts`. This file
// asks a different and larger question: when the review sheet's real wiring runs — the
// composable both the watch page and the dashboard host — does the session get counted
// ONCE, or once per layer? Two layers each raising the same event is invisible in a
// single-layer test and doubles every number in the product.
//
// Written from the acceptance criteria and the published seam only; the instrumentation
// itself was never read.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { effectScope, type EffectScope } from 'vue'
import { scheduler, toSrsState, type Rating } from '@say-again/shared'
import type { StoredCard } from '../storage/card'

vi.mock('../storage/cards-repository', () => ({
  getAll: vi.fn(async () => []),
  add: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('../storage/outbox-repository', () => ({
  enqueue: vi.fn(async () => {}),
}))
vi.mock('./record-review', () => ({
  recordReview: vi.fn(async (card: StoredCard, rating: Rating, now: Date) =>
    scheduler.next(toSrsState(card), rating, now),
  ),
}))

// The analytics seam (DD-32): mocked because the real module pulls in `wxt/storage`,
// whose `defineItem` fires a floating read at module scope in this `node` environment —
// and because it is where "how many times was this counted" can be asked at all.
vi.mock('../analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import { track, trackError } from '../analytics/track'
import { usePhrasesStore } from '../../stores/phrases'
import { useReviewSession, type ReviewSession } from './use-review-session'

const HOUR_MS = 3600_000

const card = (id: string, due: string): StoredCard => ({
  id,
  platform: 'youtube',
  video_id: `video-${id}`,
  video_title: 'A video',
  video_url: 'https://www.youtube.com/watch?v=x',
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

const dueNow = (id: string) => card(id, new Date(Date.now() - HOUR_MS).toISOString())
const dueLater = (id: string) => card(id, new Date(Date.now() + 6 * HOUR_MS).toISOString())

let scope: EffectScope | null = null

function mount(cards: StoredCard[]): ReviewSession {
  const phrasesStore = usePhrasesStore()
  phrasesStore.setCards(cards)
  scope = effectScope()
  return scope.run(() => useReviewSession({ phrasesStore }))!
}

function count(name: string): number {
  return vi.mocked(track).mock.calls.filter((call) => call[0] === name).length
}

function names(): string[] {
  return vi.mocked(track).mock.calls.map((call) => call[0] as string)
}

describe('a review session as the sheet actually runs it (SRS §4.19)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    scope?.stop()
    scope = null
    vi.useRealTimers()
  })

  it('a finished session is counted as started once, completed once, abandoned never', async () => {
    const session = mount([dueNow('a'), dueNow('b')])
    session.open()
    session.start()
    await session.rate('good')
    await session.rate('easy')

    expect(session.sheetPhase.value).toBe('summary')
    expect(count('review_session_started')).toBe(1)
    expect(count('review_session_completed')).toBe(1)
    expect(count('review_session_abandoned')).toBe(0)
  })

  it('and closing the summary afterwards changes none of those three numbers', async () => {
    // The close button on the summary runs the same teardown as giving up. If that
    // teardown raises an abandon, every finished session is also an abandoned one.
    const session = mount([dueNow('a'), dueNow('b')])
    session.open()
    session.start()
    await session.rate('good')
    await session.rate('easy')
    session.store.abort()

    expect(count('review_session_started')).toBe(1)
    expect(count('review_session_completed')).toBe(1)
    expect(count('review_session_abandoned')).toBe(0)
  })

  it('walking away in the middle is counted as abandoned once, completed never', async () => {
    const session = mount([dueNow('a'), dueNow('b')])
    session.open()
    session.start()
    await session.rate('good')
    session.store.abort()

    expect(count('review_session_started')).toBe(1)
    expect(count('review_session_abandoned')).toBe(1)
    expect(count('review_session_completed')).toBe(0)
  })

  it('one rating produces exactly one rating event, not one per layer', async () => {
    const session = mount([dueNow('a'), dueNow('b')])
    session.open()
    session.start()
    await session.rate('good')

    expect(count('review_card_rated')).toBe(1)
  })

  it('opening the sheet on a caught-up deck and closing it counts nothing', () => {
    const session = mount([dueLater('a')])
    session.open()
    expect(session.sheetPhase.value).toBe('caughtUp')
    session.store.abort()

    expect(names()).toEqual([])
  })

  it('opening the start screen and closing it without starting counts nothing', () => {
    const session = mount([dueNow('a')])
    session.open()
    expect(session.sheetPhase.value).toBe('start')
    session.store.abort()

    expect(names()).toEqual([])
  })

  it('a dead player on one card is not a session ending', async () => {
    // The card degrades to text only (DD-27); the person is still reviewing.
    const session = mount([dueNow('a'), dueNow('b')])
    session.open()
    session.start()
    session.onPlayerUnavailable('embed refused')
    await session.rate('good')

    expect(count('review_session_abandoned')).toBe(0)
    expect(count('review_session_completed')).toBe(0)
    expect(count('review_card_rated')).toBe(1)
  })
})

// SRS §4.19 names "the review player dropping to text-only" as one of the failures that
// must be counted. This is the one place in the review wiring where a failure is visible
// to a unit test at all.
describe('the review player dropping to text only (SRS §4.19, `error_occurred`)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    scope?.stop()
    scope = null
    vi.useRealTimers()
  })

  it('reports the card falling back to text as a code from the closed list', () => {
    const session = mount([dueNow('a')])
    session.open()
    session.start()
    session.onPlayerUnavailable('embed refused')

    expect(vi.mocked(trackError)).toHaveBeenCalledWith('review_player_unavailable')
  })

  it('reports nothing while the player is working', async () => {
    const session = mount([dueNow('a')])
    session.open()
    session.start()
    await session.rate('good')

    expect(vi.mocked(trackError)).not.toHaveBeenCalled()
  })

  it('never lets the player’s own reason text travel with it (AC-102)', () => {
    // The reason arrives as a plain string from an embed we do not control. `error_occurred`
    // may carry a `code` and nothing else, so the text must die at the seam, not at the wire.
    const session = mount([dueNow('a')])
    session.open()
    session.start()
    session.onPlayerUnavailable('embed refused for https://youtu.be/dQw4w9WgXcQ')

    const sent =
      JSON.stringify(vi.mocked(track).mock.calls) + JSON.stringify(vi.mocked(trackError).mock.calls)
    expect(sent).not.toContain('dQw4w9WgXcQ')
    expect(sent).not.toContain('embed refused')
  })

  it('reports it through the rate-bounded door, not the unbounded one', () => {
    const session = mount([dueNow('a')])
    session.open()
    session.start()
    session.onPlayerUnavailable('embed refused')

    expect(names()).not.toContain('error_occurred')
  })
})
