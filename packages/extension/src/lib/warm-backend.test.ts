import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { StoredCard } from './storage/card'
import { BACKEND_URL, REVIEW_RELAY_URL } from './config'
import { resetBackendWarmupForTests, warmForTranslation } from './warm-backend'
import { useReviewStore } from '../stores/review'

// The review half is driven through the STORE rather than by calling warmForReview()
// directly: what DW-67 is actually about is the MOMENT the warm-up fires — on the start
// screen, ahead of the first card — and only the store can prove that. The module on its
// own would let a wiring mistake (warming on the wrong branch, or not at all) pass.
//
// The DW-68 half is called directly. Its trigger lives in RollingSubtitles.vue as
// `watch(active, on => warmForTranslation(on, currentVideoId.value))`, and that component
// cannot be mounted here (this suite runs in a `node` environment with no DOM, no player
// and no rAF). So the contract is tested at the seam instead: `active` is passed IN, which
// is why every suppression the strip's floor covers — ad, mini-player, live stream,
// captions off, no player, transcript belonging to another video — reaches this module as
// a single `false`.

// The rating path writes to storage, which this test has no business booting.
vi.mock('./review/record-review', () => ({ recordReview: vi.fn(async () => ({})) }))
// One seam further out, same reason: the review store raises analytics events (DD-32),
// and the real seam pulls in `wxt/storage`, whose `defineItem` fires a floating read at
// module scope — in a `node` environment with no `browser` global that rejects inside WXT,
// where nothing here could catch it.
vi.mock('./analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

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

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  setActivePinia(createPinia())
  resetBackendWarmupForTests()
  fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('review relay warm-up (DW-67)', () => {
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

describe('translation warm-up on the subtitle strip (DW-68)', () => {
  it('warms the backend the first time the strip draws on a video', () => {
    warmForTranslation(true, 'vid-1')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_URL}/health`)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store', mode: 'no-cors' })
  })

  it('does not warm again while the strip keeps redrawing the same video', () => {
    warmForTranslation(true, 'vid-1')
    // Yielding to an ad and resuming, or any other re-run of the transition, buys nothing:
    // the container is already up.
    warmForTranslation(false, 'vid-1')
    warmForTranslation(true, 'vid-1')
    warmForTranslation(true, 'vid-1')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('warms again when the learner moves on to the next video, so video five is not cold', () => {
    warmForTranslation(true, 'vid-1')
    warmForTranslation(true, 'vid-2')
    warmForTranslation(true, 'vid-3')

    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('warms nothing while the strip is yielding — an ad, the mini-player, a live stream, captions off', () => {
    warmForTranslation(false, 'vid-1')

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('warms nothing before the video on screen is known', () => {
    warmForTranslation(true, '')

    expect(fetchMock).not.toHaveBeenCalled()
    // …and the empty id must not have consumed the latch for the real one that follows.
    warmForTranslation(true, 'vid-1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('changes nothing when the warm-up is rejected — the next video still warms', async () => {
    fetchMock.mockRejectedValue(new Error('backend unreachable'))

    expect(() => warmForTranslation(true, 'vid-1')).not.toThrow()
    // The rejection settles on a later microtask; an unhandled one would fail the run.
    await Promise.resolve()
    await Promise.resolve()

    warmForTranslation(true, 'vid-2')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('survives a fetch that throws synchronously', () => {
    fetchMock.mockImplementation(() => {
      throw new TypeError('Failed to construct Request')
    })

    expect(() => warmForTranslation(true, 'vid-1')).not.toThrow()
  })
})

describe('the two warm-ups against one Cloud Run service', () => {
  it('does not fire twice when the review is opened moments after the strip appeared', () => {
    // Same origin in this build (REVIEW_RELAY_URL defaults to BACKEND_URL), which is the
    // production topology: the strip already woke the container, so the review adds nothing.
    expect(new URL(REVIEW_RELAY_URL).origin).toBe(new URL(BACKEND_URL).origin)

    warmForTranslation(true, 'vid-1')
    const store = useReviewStore()
    store.openReview(due, NOW)

    expect(store.phase).toBe('start')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(`${BACKEND_URL}/health`)
  })

  it('still re-warms per video after a review has been opened', () => {
    const store = useReviewStore()
    store.openReview(due, NOW)
    warmForTranslation(true, 'vid-1')
    warmForTranslation(true, 'vid-2')

    // The review's one-shot latch must not swallow the strip's per-video re-warms — that
    // would put the tab back where DW-68 started by video five.
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
