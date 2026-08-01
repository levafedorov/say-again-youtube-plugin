import { describe, it, expect, vi } from 'vitest'
import { runSyncPass } from './sync-engine'
import type { SyncPassDeps } from './sync-engine'
import type { Card } from '@say-again/shared'
import type { AuthSession } from '@say-again/shared'
import type { OutboxOp } from '../storage/outbox-repository'

const SESSION: AuthSession = {
  accessToken: 'test-token',
  refreshToken: 'refresh',
  expiresAt: 9999999999,
  user: { id: 'user-1', email: 'u@example.com' },
}

const CARD: Card = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  platform: 'youtube',
  video_id: 'v1',
  video_title: 'T',
  video_url: 'https://youtube.com/v1',
  phrase_text: 'hello',
  timestamp_seconds: 5,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
}

function makeDeps(overrides: Partial<SyncPassDeps> = {}): SyncPassDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    getOutbox: vi.fn(async () => []),
    dequeueOp: vi.fn(async () => {}),
    postCard: vi.fn(async () => ({ ok: true as const })),
    deleteCard: vi.fn(async () => ({ ok: true as const })),
    postReview: vi.fn(async () => ({ ok: true as const })),
    listCards: vi.fn(async () => ({ ok: true as const, cards: [CARD] })),
    applyHydration: vi.fn(async () => {}),
    // No sign-out during the pass unless a test says otherwise (DW-49).
    getSignOutEpoch: vi.fn(() => 0),
    ...overrides,
  }
}

describe('runSyncPass — inactive without session (AC12)', () => {
  it('returns inactive and makes no API calls when no session', async () => {
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    const result = await runSyncPass(deps)
    expect(result.status).toBe('inactive')
    expect(deps.postCard).not.toHaveBeenCalled()
    expect(deps.listCards).not.toHaveBeenCalled()
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })
})

describe('runSyncPass — flush-before-hydrate ordering (AC5)', () => {
  it('with no outbox ops: hydrates after empty flush', async () => {
    const deps = makeDeps({ getOutbox: vi.fn(async () => []) })
    const result = await runSyncPass(deps)
    expect(deps.applyHydration).toHaveBeenCalledWith([CARD])
    expect(result.hydrated).toBe(true)
  })

  it('with successful create op: dequeues, then hydrates (AC5)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const callOrder: string[] = []
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => { callOrder.push('post'); return { ok: true as const } }),
      dequeueOp: vi.fn(async () => { callOrder.push('dequeue') }),
      applyHydration: vi.fn(async () => { callOrder.push('hydrate') }),
    })
    await runSyncPass(deps)
    expect(callOrder).toEqual(['post', 'dequeue', 'hydrate'])
  })

  it('failed op: op stays queued and hydrate is SKIPPED (AC5/AC6)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'service_unavailable' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
    expect(result.hydrated).toBe(false)
  })

  it('401 on flush: op stays queued, no refresh attempted (AC12)', async () => {
    const deleteOp: OutboxOp = { kind: 'delete', id: CARD.id }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [deleteOp]),
      deleteCard: vi.fn(async () => ({ ok: false as const, code: 'unauthenticated' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
  })

  it('delete op: calls deleteCard and dequeues on success (AC3)', async () => {
    const deleteOp: OutboxOp = { kind: 'delete', id: CARD.id }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [deleteOp]),
    })
    await runSyncPass(deps)
    expect(deps.deleteCard).toHaveBeenCalledWith('test-token', CARD.id)
    expect(deps.dequeueOp).toHaveBeenCalledWith(deleteOp)
  })

  it('network error: op stays queued (AC6)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => { throw new Error('network failure') }),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
  })
})

describe('runSyncPass — limit_reached backstop (Story 4.2, AC6 — align-on-403)', () => {
  it('drops the rejected op and HYDRATES so local converges to the server list', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    // Server rejects the create (already at the free cap) and its authoritative
    // list does NOT contain the rejected card.
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'limit_reached' as const })),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [] })),
    })
    const result = await runSyncPass(deps)
    // Non-transient → dequeued so it never retries (does NOT hammer the outbox).
    expect(deps.dequeueOp).toHaveBeenCalledWith(createOp)
    // NOT counted as a transient failure — so the pass proceeds to hydrate.
    expect(result.failedCount).toBe(0)
    // Align-on-403: the local list converges to the server's authoritative list,
    // reconciling the rejected card away rather than leaving a local-only orphan.
    expect(deps.applyHydration).toHaveBeenCalledWith([])
    expect(result.hydrated).toBe(true)
  })

  it('a limit_reached on ONE create drops only that op; a sibling success flushes, then hydrates', async () => {
    const CARD_2: Card = { ...CARD, id: 'aaaaaaaa-0000-4000-8000-000000000002' }
    const okOp: OutboxOp = { kind: 'create', card: CARD }
    const limitOp: OutboxOp = { kind: 'create', card: CARD_2 }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [okOp, limitOp]),
      postCard: vi.fn(async (_t, card) =>
        card.id === CARD_2.id
          ? ({ ok: false as const, code: 'limit_reached' as const })
          : ({ ok: true as const }),
      ),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(okOp)
    expect(deps.dequeueOp).toHaveBeenCalledWith(limitOp)
    expect(result.flushedCount).toBe(1)
    // Outbox fully drained (one flushed, one dropped) → the pass hydrates and aligns.
    expect(deps.applyHydration).toHaveBeenCalled()
    expect(result.hydrated).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Epic 12 (DD-26, FR40): the `review` op in the flush loop.
// ---------------------------------------------------------------------------

const REVIEW_STATE = {
  due_at: '2026-08-01T00:00:00.000Z',
  interval_days: 4,
  ease: 2.5,
  reps: 1,
  reviewed_at: '2026-07-25T12:00:00.000Z',
}
const reviewOp: OutboxOp = { kind: 'review', id: CARD.id, state: REVIEW_STATE }

describe('runSyncPass — review ops (Epic 12)', () => {
  it('sends a queued rating and dequeues it on success', async () => {
    const deps = makeDeps({ getOutbox: vi.fn(async () => [reviewOp]) })
    const result = await runSyncPass(deps)
    expect(deps.postReview).toHaveBeenCalledWith(SESSION.accessToken, CARD.id, REVIEW_STATE)
    expect(deps.dequeueOp).toHaveBeenCalledWith(reviewOp)
    expect(result.flushedCount).toBe(1)
  })

  it('keeps the rating queued on a transient failure and skips the hydrate', async () => {
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [reviewOp]),
      postReview: vi.fn(async () => ({ ok: false as const, code: 'service_unavailable' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
    expect(result.hydrated).toBe(false)
  })

  it('keeps the rating queued when the network is down (offline → deliver later)', async () => {
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [reviewOp]),
      postReview: vi.fn(async () => ({ ok: false as const, code: 'network_error' as const })),
    })
    await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
  })

  it('DROPS the rating when the card is gone (404) — retrying can never succeed', async () => {
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [reviewOp]),
      postReview: vi.fn(async () => ({ ok: false as const, code: 'not_found' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(reviewOp)
    expect(result.failedCount).toBe(0)
    expect(result.hydrated).toBe(true) // a dropped op must not block the hydrate
  })

  it('DROPS the rating when the server rejects the payload (400) — the identical bytes can only be rejected again', async () => {
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [reviewOp]),
      postReview: vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(reviewOp)
    expect(result.failedCount).toBe(0)
    // The point of dropping it: a kept op would gate the hydrate below forever, so the
    // user's cards would quietly stop arriving from their other devices.
    expect(result.hydrated).toBe(true)
  })

  it('DROPS a rejected delete too — the card is already gone on this device', async () => {
    const deleteOp: OutboxOp = { kind: 'delete', id: 'not-a-uuid' }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [deleteOp]),
      deleteCard: vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(deleteOp)
    expect(result.hydrated).toBe(true)
  })

  it('KEEPS a rejected create — dropping it would let the hydrate erase a card the user saved', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
    // Blocking the hydrate is the deliberate cost of not losing the card (DW-60).
    expect(result.hydrated).toBe(false)
  })

  it('sends ratings alongside creates and deletes, in queue order', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deleteOp: OutboxOp = { kind: 'delete', id: 'other' }
    const deps = makeDeps({ getOutbox: vi.fn(async () => [createOp, reviewOp, deleteOp]) })
    const result = await runSyncPass(deps)
    expect(deps.postCard).toHaveBeenCalled()
    expect(deps.postReview).toHaveBeenCalled()
    expect(deps.deleteCard).toHaveBeenCalled()
    expect(result.flushedCount).toBe(3)
  })
})
