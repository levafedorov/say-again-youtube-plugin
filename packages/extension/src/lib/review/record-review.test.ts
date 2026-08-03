import { describe, it, expect, vi, beforeEach } from 'vitest'

const repo = vi.hoisted(() => ({ update: vi.fn(async () => {}) }))
const outbox = vi.hoisted(() => ({ enqueue: vi.fn(async () => {}) }))

vi.mock('../storage/cards-repository', () => repo)
vi.mock('../storage/outbox-repository', () => outbox)
// The analytics seam (DD-32). Mocked because the real module pulls in `wxt/storage`,
// whose `defineItem` fires a floating read at module scope, and this suite runs in a
// `node` environment with no `browser` global — so the rejection lands inside WXT, where
// nothing in this file could catch it.
vi.mock('../analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import { recordReview } from './record-review'
import { track, trackError } from '../analytics/track'
import type { StoredCard } from '../storage/card'

const NOW = new Date('2026-07-24T12:00:00.000Z')

const card: StoredCard = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  phrase_text: 'the sound of the eighties',
  platform: 'youtube',
  video_id: 'v',
  video_title: 't',
  video_url: 'u',
  timestamp_seconds: 220,
  created_at: '2026-07-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
  srs_due_at: '2026-07-01T00:00:00.000Z',
  srs_interval_days: 0,
  srs_ease: 2.5,
  srs_reps: 0,
  srs_reviewed_at: null,
}

describe('recordReview (DD-26, FR40)', () => {
  beforeEach(() => {
    repo.update.mockClear()
    outbox.enqueue.mockClear()
  })

  it('writes the new schedule onto the card locally', async () => {
    await recordReview(card, 'good', NOW)
    expect(repo.update).toHaveBeenCalledWith(card.id, {
      srs_due_at: '2026-07-25T12:00:00.000Z', // a new card rated Good comes back in a day
      srs_interval_days: 1,
      srs_ease: 2.5,
      srs_reps: 1,
      srs_reviewed_at: NOW.toISOString(),
    })
  })

  it('writes locally BEFORE queueing the cloud write (NFR7)', async () => {
    const order: string[] = []
    repo.update.mockImplementationOnce(async () => {
      order.push('local')
    })
    outbox.enqueue.mockImplementationOnce(async () => {
      order.push('outbox')
    })
    await recordReview(card, 'easy', NOW)
    expect(order).toEqual(['local', 'outbox'])
  })

  it('queues a review op carrying the same state it wrote', async () => {
    const state = await recordReview(card, 'hard', NOW)
    expect(outbox.enqueue).toHaveBeenCalledWith({ kind: 'review', id: card.id, state })
  })

  it('does not throw when the outbox write fails — the local schedule is already correct', async () => {
    outbox.enqueue.mockRejectedValueOnce(new Error('storage full'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(recordReview(card, 'again', NOW)).resolves.toBeDefined()
    expect(repo.update).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('returns the state so the caller can show the interval it produced', async () => {
    const state = await recordReview(card, 'again', NOW)
    expect(state.reviewed_at).toBe(NOW.toISOString())
    expect(state.reps).toBe(0)
  })
})

// Written from SRS §4.19's `error_occurred` row alone, without reading the instrumentation. A rating that cannot
// be queued for the cloud is a real failure — the person's schedule is right on this
// device and will silently never reach another one — and it is exactly the kind that
// today leaves only a `console.warn` nobody reads.
describe('what a failed rating reports (SRS §4.19, `error_occurred`)', () => {
  beforeEach(() => {
    repo.update.mockClear()
    outbox.enqueue.mockClear()
    vi.mocked(track).mockClear()
    vi.mocked(trackError).mockClear()
  })

  it('reports nothing when the rating is written and queued normally', async () => {
    await recordReview(card, 'good', NOW)
    expect(vi.mocked(trackError)).not.toHaveBeenCalled()
    expect(vi.mocked(track).mock.calls.map((c) => c[0])).not.toContain('error_occurred')
  })

  it('reports a code when the rating cannot be queued for the cloud', async () => {
    outbox.enqueue.mockRejectedValueOnce(new Error('storage full'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await recordReview(card, 'again', NOW)
    warn.mockRestore()

    expect(vi.mocked(trackError)).toHaveBeenCalledWith('outbox_enqueue_failed')
  })

  it('never reports the failure as text — the message carries a card id today', async () => {
    outbox.enqueue.mockRejectedValueOnce(new Error(`enqueue failed for card ${card.id}`))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await recordReview(card, 'again', NOW)
    warn.mockRestore()

    const sent = JSON.stringify(vi.mocked(track).mock.calls) + JSON.stringify(vi.mocked(trackError).mock.calls)
    expect(sent).not.toContain(card.id)
    expect(sent).not.toContain('enqueue failed for card')
  })

  it('reports the failure through the rate-bounded door, not the unbounded one', async () => {
    // `error_occurred` has a per-code budget that lives behind `trackError`; a call site
    // that reaches for `track('error_occurred', …)` directly escapes it, and a storage
    // fault that repeats on every rating then fills the queue with copies of itself.
    outbox.enqueue.mockRejectedValue(new Error('storage full'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let i = 0; i < 10; i++) await recordReview(card, 'good', NOW)
    warn.mockRestore()
    outbox.enqueue.mockReset()
    outbox.enqueue.mockImplementation(async () => {})

    expect(vi.mocked(track).mock.calls.map((c) => c[0])).not.toContain('error_occurred')
    expect(vi.mocked(trackError).mock.calls.every((c) => c[0] === 'outbox_enqueue_failed')).toBe(true)
  })
})
