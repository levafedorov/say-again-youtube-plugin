import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { StoredCard } from '../storage/card'
import { REVIEW_RELAY_URL } from '../config'
import { resetRelayWarmupForTests } from './warm-relay'
import { useReviewStore } from '../../stores/review'

// Driven through the STORE rather than by calling warmReviewRelay() directly: what DW-67
// is actually about is the moment the warm-up fires — on the start screen, ahead of the
// first card — and only the store can prove that. The module on its own would let a wiring
// mistake (warming on the wrong branch, or not at all) pass.

// The rating path writes to storage, which this test has no business booting.
vi.mock('./record-review', () => ({ recordReview: vi.fn(async () => ({})) }))

const NOW = new Date('2026-07-28T12:00:00.000Z')

const card = (id: string, due = '2026-07-28T11:00:00.000Z'): StoredCard => ({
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

const due = [card('a'), card('b')]

describe('review relay warm-up (DW-67)', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    resetRelayWarmupForTests()
    fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('warms the relay the moment the start screen opens, so the first card is not cold', () => {
    const store = useReviewStore()
    store.openReview(due, NOW)

    expect(store.phase).toBe('start')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(REVIEW_RELAY_URL)
    // `no-store` is load-bearing: the relay is served `Cache-Control: public, max-age=3600`,
    // so a cacheable request would be answered locally and warm nothing.
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store', mode: 'no-cors' })
  })

  it('does not warm again when the learner closes and reopens the review in one sitting', () => {
    const store = useReviewStore()
    store.openReview(due, NOW)
    store.close()
    store.openReview(due, NOW)
    store.close()
    store.openReview(due, NOW)

    expect(store.phase).toBe('start')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('spends nothing when nothing is due — that session never renders a card', () => {
    const store = useReviewStore()
    store.openReview([card('a', '2026-07-29T00:00:00.000Z')], NOW)

    expect(store.phase).toBe('caughtUp')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens the session normally when the warm-up is rejected — it is not a dependency', async () => {
    fetchMock.mockRejectedValue(new Error('backend unreachable'))
    const store = useReviewStore()

    expect(() => store.openReview(due, NOW)).not.toThrow()
    expect(store.phase).toBe('start')
    expect(store.dueCount).toBe(2)

    // The rejection settles on a later microtask; an unhandled one would fail the run.
    await Promise.resolve()
    await Promise.resolve()

    store.setSize(1)
    store.start(due, NOW)
    expect(store.phase).toBe('card')
    expect(store.currentCard?.id).toBe('a')
  })

  it('opens the session normally when fetch throws synchronously', () => {
    fetchMock.mockImplementation(() => {
      throw new TypeError('Failed to construct Request')
    })
    const store = useReviewStore()

    expect(() => store.openReview(due, NOW)).not.toThrow()
    expect(store.phase).toBe('start')
  })
})
