import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { scheduler, toSrsState, type Rating } from '@say-again/shared'
import type { StoredCard } from '../storage/card'

// The card repository and the outbox are other stories' seams — this file is about the
// wiring between the phrases store, the review store and the sheet, so keep storage out.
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

// The analytics seam (DD-32), kept out for the same reason storage is — and for one more:
// the real module pulls in `wxt/storage`, whose `defineItem` fires a floating read at
// module scope, and this suite runs in a `node` environment with no `browser` global.
vi.mock('../analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import { usePhrasesStore } from '../../stores/phrases'
import { useReviewSession, type ReviewSession } from './use-review-session'

const HOUR_MS = 3600_000

const card = (id: string, due: string, overrides: Partial<StoredCard> = {}): StoredCard => ({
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
  ...overrides,
})

const dueNow = (id: string) => card(id, new Date(Date.now() - HOUR_MS).toISOString())
const dueLater = (id: string, inMs: number) => card(id, new Date(Date.now() + inMs).toISOString())

let scope: EffectScope | null = null

/** Run the composable in its own effect scope, the way a component would host it. */
function mount(opts: { cards?: StoredCard[]; onOpen?: () => void } = {}): ReviewSession {
  const phrasesStore = usePhrasesStore()
  phrasesStore.setCards(opts.cards ?? [])
  scope = effectScope()
  return scope.run(() => useReviewSession({ phrasesStore, onOpen: opts.onOpen }))!
}

describe('useReviewSession — the shared review wiring (Stories 12.2 / 12.4)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })

  afterEach(() => {
    scope?.stop()
    scope = null
    vi.useRealTimers()
  })

  it('offers no review launcher to someone who has never saved a card', () => {
    // The defect this guards: with the button always present, a brand-new user clicked it
    // and read "All caught up — nothing is due right now", which is nonsense to them.
    const session = mount({ cards: [] })
    expect(session.reviewAvailable.value).toBe(false)
  })

  it('offers the launcher as soon as one card exists, even with nothing due yet', () => {
    const session = mount({ cards: [dueLater('a', 6 * HOUR_MS)] })
    expect(session.reviewAvailable.value).toBe(true)
    expect(session.dueCount.value).toBe(0)
  })

  it('badges the count of cards due across the whole collection', () => {
    const session = mount({ cards: [dueNow('a'), dueNow('b'), dueLater('c', 6 * HOUR_MS)] })
    expect(session.dueCount.value).toBe(2)
  })

  it('picks up a card whose interval elapses while the panel just sits open', () => {
    // Without the tick the badge would keep a frozen "now" and never notice.
    const session = mount({ cards: [dueLater('a', 10_000)] })
    expect(session.dueCount.value).toBe(0)
    vi.advanceTimersByTime(30_000)
    expect(session.dueCount.value).toBe(1)
  })

  it('opens the session over the CURRENT cards, so the due count is never stale', () => {
    const session = mount({ cards: [dueNow('a'), dueNow('b')] })
    session.open()
    expect(session.store.phase).toBe('start')
    expect(session.store.dueCount).toBe(2)
    expect(session.sheetPhase.value).toBe('start')
  })

  it('goes straight to "all caught up" when a saved collection has nothing due', () => {
    const session = mount({ cards: [dueLater('a', 6 * HOUR_MS)] })
    session.open()
    expect(session.sheetPhase.value).toBe('caughtUp')
  })

  it('maps the current card into the shape the sheet renders', () => {
    const session = mount({
      cards: [dueNow('a')],
      onOpen: undefined,
    })
    session.open()
    session.start()
    expect(session.sheetCard.value).toEqual({
      id: 'a',
      phrase_text: 'phrase a',
      translation: null,
      video_id: 'video-a',
      video_title: 'A video',
      timestamp_seconds: 12,
      phrase_end_seconds: null,
    })
  })

  it('tells the host page a session started, so the watch page can pause its video (AC-95)', async () => {
    const onOpen = vi.fn()
    const session = mount({ cards: [dueNow('a')], onOpen })
    expect(onOpen).not.toHaveBeenCalled()
    session.open()
    await nextTick()
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('works with no host-page callback at all — the dashboard has no video to pause', async () => {
    const session = mount({ cards: [dueNow('a')] })
    session.open()
    await nextTick()
    expect(session.store.open).toBe(true)
  })

  it('drops the card to text only when the player says it cannot play, per card (DD-27)', async () => {
    const session = mount({ cards: [dueNow('a'), dueNow('b')] })
    session.open()
    session.start()
    expect(session.mediaAvailable.value).toBe(true)

    session.onPlayerUnavailable('embed refused')
    expect(session.mediaAvailable.value).toBe(false)

    // One dead video must not condemn the next card.
    await session.rate('good')
    await nextTick()
    expect(session.mediaAvailable.value).toBe(true)
  })

  it('retires its clock with the host component', () => {
    mount({ cards: [dueNow('a')] })
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    scope!.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
