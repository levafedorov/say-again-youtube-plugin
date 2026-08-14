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
    // DD-41: no bulk upload outstanding unless a test says otherwise.
    isUploadPending: vi.fn(async () => false),
    ...overrides,
  }
}

/**
 * A fake outbox that behaves like the real repository: an op that has been dequeued is
 * really gone from it. The pass reads the outbox TWICE (once to flush, once immediately
 * before the hydration), so a plain `async () => [op]` would tell the second read that an
 * op the pass had just flushed and dequeued was still sitting in the queue — something the
 * repository can never do. `onDequeue` is for the tests that also want to observe the
 * dequeue (call ordering, a sign-out landing on it).
 */
function outboxFake(initial: OutboxOp[], onDequeue?: (op: OutboxOp) => void) {
  let queue = [...initial]
  return {
    getOutbox: vi.fn(async () => [...queue]),
    dequeueOp: vi.fn(async (op: OutboxOp) => {
      queue = queue.filter((o) => o !== op)
      onDequeue?.(op)
    }),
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
      ...outboxFake([createOp], () => { callOrder.push('dequeue') }),
      postCard: vi.fn(async () => { callOrder.push('post'); return { ok: true as const } }),
      applyHydration: vi.fn(async () => { callOrder.push('hydrate') }),
    })
    await runSyncPass(deps)
    expect(callOrder).toEqual(['post', 'dequeue', 'hydrate'])
  })

  it('failed op: op stays queued and hydrate is SKIPPED (AC5/AC6)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      // Constant fake, not `outboxFake`, and that is correct HERE: the flush fails, so the
      // pass stops at the `failedCount === 0` gate and never reaches the second outbox read
      // (DW-51). Nothing this fake says about the queue after a dequeue can be observed.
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
      // Constant fake is fine here too: the flush fails, so the second read never happens.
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
      // The one constant fake whose pass DOES reach the second read — and it is still fine,
      // for the other reason: this test is about the UP direction only and asserts nothing
      // about hydration, so which branch the pass takes afterwards is not its business.
      // Anything asserting a hydrate must use `outboxFake` (DW-51).
      getOutbox: vi.fn(async () => [deleteOp]),
    })
    await runSyncPass(deps)
    expect(deps.deleteCard).toHaveBeenCalledWith('test-token', CARD.id)
    expect(deps.dequeueOp).toHaveBeenCalledWith(deleteOp)
  })

  it('network error: op stays queued (AC6)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      // Constant fake is fine here: the flush throws, so the second read never happens.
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
      ...outboxFake([createOp]),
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
      ...outboxFake([okOp, limitOp]),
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
      // Constant fake is fine here: the flush fails, so the second read never happens.
      getOutbox: vi.fn(async () => [reviewOp]),
      postReview: vi.fn(async () => ({ ok: false as const, code: 'network_error' as const })),
    })
    await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
  })

  it('DROPS the rating when the card is gone (404) — retrying can never succeed', async () => {
    const deps = makeDeps({
      ...outboxFake([reviewOp]),
      postReview: vi.fn(async () => ({ ok: false as const, code: 'not_found' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(reviewOp)
    expect(result.failedCount).toBe(0)
    expect(result.hydrated).toBe(true) // a dropped op must not block the hydrate
  })

  it('DROPS the rating when the server rejects the payload (400) — the identical bytes can only be rejected again', async () => {
    const deps = makeDeps({
      ...outboxFake([reviewOp]),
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
      ...outboxFake([deleteOp]),
      deleteCard: vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(deleteOp)
    expect(result.hydrated).toBe(true)
  })

  it('KEEPS a rejected create — dropping it would let the hydrate erase a card the user saved', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      // Constant fake is fine here: the flush fails, so the second read never happens.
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
    const deps = makeDeps({ ...outboxFake([createOp, reviewOp, deleteOp]) })
    const result = await runSyncPass(deps)
    expect(deps.postCard).toHaveBeenCalled()
    expect(deps.postReview).toHaveBeenCalled()
    expect(deps.deleteCard).toHaveBeenCalled()
    expect(result.flushedCount).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// B2 / DW-49 — a Sign out landing while a pass is in flight must not write the
// departed account's cards back onto the device.
//
// The story being prevented: the pass reads the session, goes to the network,
// and while it is waiting the user presses Sign out — session cleared, card
// cache emptied, outbox cleared. The late response then re-writes the departed
// account's cards into local storage, where nothing ever cleans them up, and a
// different account signing in on the same machine uploads them into its own
// cloud. The sign-out EPOCH (a counter bumped at the start of every sign-out)
// is what tells the pass that this happened.
//
// Written from the acceptance criteria only, without reading the guard.
// ---------------------------------------------------------------------------

/** A second, unrelated account on the same machine (DD-29). */
const OTHER_SESSION: AuthSession = {
  accessToken: 'other-account-token',
  refreshToken: 'other-account-refresh',
  expiresAt: 9999999999,
  user: { id: 'user-2', email: 'someone-else@example.com' },
}

describe('runSyncPass — a sign-out landing mid-pass (DD-29)', () => {
  it('sign-out lands while the card list is downloading: nothing is written locally', async () => {
    let epoch = 0
    const deps = makeDeps({
      // The Sign out lands while this fetch is in flight: it bumps the epoch
      // and (in the worker) clears the session, the card cache and the outbox.
      listCards: vi.fn(async () => {
        epoch += 1
        return { ok: true as const, cards: [CARD] }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await runSyncPass(deps)

    // Not "hydrated with an empty list" — no write at all. Writing [] would
    // still be this pass overwriting whatever the sign-out left behind.
    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('sign-out lands while the outbox is flushing: the later download is still not written', async () => {
    let epoch = 0
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      ...outboxFake([createOp]),
      postCard: vi.fn(async () => {
        epoch += 1
        return { ok: true as const }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('sign-out lands after the download, during the dequeue: the download is not written', async () => {
    let epoch = 0
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      ...outboxFake([createOp], () => {
        epoch += 1
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('two sign-outs during one pass are still caught', async () => {
    let epoch = 4
    const deps = makeDeps({
      listCards: vi.fn(async () => {
        epoch += 2 // signed out, signed in, signed out again
        return { ok: true as const, cards: [CARD] }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })
})

describe('runSyncPass — the guard keys on a sign-out HAVING HAPPENED (DD-29)', () => {
  it('signed out and immediately signed in as ANOTHER account: the departed account\'s cards are still dropped', async () => {
    let epoch = 0
    // First read (at the top of the pass) is the account that owns this pass.
    // Every later read is the account that signed in after the sign-out — so a
    // "is there a session now?" re-check would happily say yes and let the
    // departed account's download through. Only the epoch catches this.
    let sessionReads = 0
    const getSession = vi.fn(async () => {
      sessionReads += 1
      return sessionReads === 1 ? SESSION : OTHER_SESSION
    })
    const deps = makeDeps({
      getSession,
      listCards: vi.fn(async () => {
        epoch += 1 // Sign out …then user-2 signs in; a session exists again.
        return { ok: true as const, cards: [CARD] }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)

    // Premise check: a session really is present at write time, so this test
    // fails for the right reason if the guard is ever weakened to a getSession()
    // re-read.
    expect(await deps.getSession()).toBe(OTHER_SESSION)
  })

  it('sign-outs that happened BEFORE the pass began do not block it — the snapshot is per-pass', async () => {
    // The counter is monotonic and never resets, so an implementation that
    // compared it against zero (rather than against this pass's own snapshot)
    // would refuse to ever sync again after the first sign-out.
    const deps = makeDeps({ getSignOutEpoch: () => 7 })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).toHaveBeenCalledWith([CARD])
    expect(result.hydrated).toBe(true)
  })
})

describe('runSyncPass — no sign-out, no behaviour change (DD-29)', () => {
  // Deliberately restates behaviour the suite already covers: these are the
  // negative control for the guard. If the guard ever fires when no sign-out
  // occurred, this block is what says so.

  it('an ordinary pass hydrates the server list exactly as before', async () => {
    const deps = makeDeps()
    const result = await runSyncPass(deps)
    expect(deps.applyHydration).toHaveBeenCalledWith([CARD])
    expect(result.hydrated).toBe(true)
    expect(result.status).toBe('flushed')
  })

  it('flush ordering is untouched: post, then dequeue, then hydrate', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const callOrder: string[] = []
    const deps = makeDeps({
      ...outboxFake([createOp], () => { callOrder.push('dequeue') }),
      postCard: vi.fn(async () => { callOrder.push('post'); return { ok: true as const } }),
      applyHydration: vi.fn(async () => { callOrder.push('hydrate') }),
    })
    await runSyncPass(deps)
    expect(callOrder).toEqual(['post', 'dequeue', 'hydrate'])
  })

  it('align-on-403 is untouched: a limit_reached create is dropped and the pass still hydrates', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      ...outboxFake([createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'limit_reached' as const })),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [] })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(createOp)
    expect(result.failedCount).toBe(0)
    expect(deps.applyHydration).toHaveBeenCalledWith([])
    expect(result.hydrated).toBe(true)
  })

  it('the drain gate is untouched: a transient failure still skips the hydrate', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      // Constant fake ON PURPOSE: this is the negative control for the `failedCount === 0`
      // gate, and the gate must be what stops the hydrate. The flush fails, so the pass
      // never reaches the second outbox read — if that ever stops being true, this test has
      // started proving DW-51's skip instead of the gate it is named for.
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'service_unavailable' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
    expect(result.hydrated).toBe(false)
  })

  it('a pass with no session is still inactive and touches nothing', async () => {
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    const result = await runSyncPass(deps)
    expect(result.status).toBe('inactive')
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })
})

describe('runSyncPass — a dropped write is silent (DD-29)', () => {
  it('the pass resolves normally, reports the flush it really did, and counts no failure', async () => {
    let epoch = 0
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      ...outboxFake([createOp]),
      listCards: vi.fn(async () => {
        epoch += 1
        return { ok: true as const, cards: [CARD] }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await runSyncPass(deps)

    // No throw (awaiting it above is the assertion) and nothing that reads as
    // an error to the caller: the outbox genuinely drained, so the pass is a
    // 'flushed' one — which is exactly what the worker treats as success.
    expect(result.status).toBe('flushed')
    expect(result.failedCount).toBe(0)
    expect(result.flushedCount).toBe(1)
    expect(result.hydrated).toBe(false)
  })

  it('nothing is retried on the dropped write\'s account: no re-fetch, no re-queue', async () => {
    let epoch = 0
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      ...outboxFake([createOp]),
      listCards: vi.fn(async () => {
        epoch += 1
        return { ok: true as const, cards: [CARD] }
      }),
      getSignOutEpoch: () => epoch,
    })

    await runSyncPass(deps)

    expect(deps.listCards).toHaveBeenCalledTimes(1) // no second attempt
    expect(deps.postCard).toHaveBeenCalledTimes(1)
    expect(deps.dequeueOp).toHaveBeenCalledTimes(1) // the op it really flushed
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })

  it('the next pass after a fresh sign-in hydrates normally — the guard does not latch', async () => {
    let epoch = 0
    const raced = makeDeps({
      listCards: vi.fn(async () => {
        epoch += 1
        return { ok: true as const, cards: [CARD] }
      }),
      getSignOutEpoch: () => epoch,
    })
    await runSyncPass(raced)
    expect(raced.applyHydration).not.toHaveBeenCalled()

    // user-2 has now signed in; the counter has settled at its new value.
    const NEW_CARD: Card = { ...CARD, id: 'aaaaaaaa-0000-4000-8000-000000000009' }
    const after = makeDeps({
      getSession: vi.fn(async () => OTHER_SESSION),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [NEW_CARD] })),
      getSignOutEpoch: () => epoch,
    })
    const result = await runSyncPass(after)

    expect(after.applyHydration).toHaveBeenCalledWith([NEW_CARD])
    expect(result.hydrated).toBe(true)
  })
})
