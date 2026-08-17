// ---------------------------------------------------------------------------
// DW-51 / batch item C — a card saved (or deleted) WHILE the server card list is
// downloading must not vanish (or come back from the dead).
//
// The story being prevented: the user saves a card, sees it appear in the list,
// and it disappears for up to a minute before returning on its own. The pass
// reads the outbox once at the very start, then spends a whole network
// round-trip inside `listCards`, and only then decides — on that stale snapshot
// — that it is safe to replace the local card list with the server's. A card
// saved inside that window is in neither list, so it is wiped. The mirror case
// is a just-deleted card flickering back onto the screen.
//
// The mechanism under test (AC-C.3): the outbox is read AGAIN immediately
// before the hydration; a non-empty outbox means this pass skips the hydration
// and reports `hydrated: false`. The next pass flushes up first, then hydrates.
//
// Written from the acceptance criteria and the public interface only, without
// reading the implementation — same discipline as the DW-49 block in
// `sync-engine.test.ts`, and for the same reason.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi } from 'vitest'
import { runSyncPass } from './sync-engine'
import type { SyncPassDeps } from './sync-engine'
import type { Card, AuthSession, SrsState } from '@say-again/shared'
import type { OutboxOp } from '../storage/outbox-repository'
import type { CardListResult } from './cards-api'

const SESSION: AuthSession = {
  accessToken: 'test-token',
  refreshToken: 'refresh',
  expiresAt: 9999999999,
  user: { id: 'user-1', email: 'u@example.com' },
}

/** The card that is already safely in the cloud before anything happens. */
const OLD_CARD: Card = {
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

/** The card the user saves DURING the download — the one that must not vanish. */
const FRESH_CARD: Card = {
  ...OLD_CARD,
  id: 'aaaaaaaa-0000-4000-8000-00000000002f',
  phrase_text: 'saved while the list was downloading',
  timestamp_seconds: 42,
}

const REVIEW_STATE: SrsState = {
  due_at: '2026-08-01T00:00:00.000Z',
  interval_days: 4,
  ease: 2.5,
  reps: 1,
  reviewed_at: '2026-07-25T12:00:00.000Z',
}

/**
 * A fake outbox that behaves like the real one instead of like a constant: what
 * `getOutbox` returns changes as ops are enqueued and dequeued. That is the
 * whole point here — the bug only exists because the outbox can change between
 * the first read and the moment the local list is replaced, so a fake that
 * always answers the same thing cannot see it.
 */
function makeFakeOutbox(initial: OutboxOp[] = []) {
  let ops: OutboxOp[] = [...initial]
  return {
    /** The user saving / deleting / rating a card while the pass runs. */
    enqueue(op: OutboxOp) {
      ops.push(op)
    },
    /** What is queued right now, as an outside observer would see it. */
    contents(): OutboxOp[] {
      return [...ops]
    },
    getOutbox: vi.fn(async () => [...ops]),
    dequeueOp: vi.fn(async (op: OutboxOp) => {
      ops = ops.filter((queued) => queued !== op)
    }),
  }
}

/** A promise whose resolution this test controls — a network call held open. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function makeDeps(overrides: Partial<SyncPassDeps> = {}): SyncPassDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    getOutbox: vi.fn(async () => []),
    dequeueOp: vi.fn(async () => {}),
    postCard: vi.fn(async () => ({ ok: true as const })),
    deleteCard: vi.fn(async () => ({ ok: true as const })),
    postReview: vi.fn(async () => ({ ok: true as const })),
    listCards: vi.fn(async () => ({ ok: true as const, cards: [OLD_CARD] })),
    applyHydration: vi.fn(async () => {}),
    getSignOutEpoch: vi.fn(() => 0),
    // DD-41: no bulk upload outstanding unless a test says otherwise.
    isUploadPending: vi.fn(async () => false),
    ...overrides,
  }
}

/**
 * Runs one pass with the server card-list download held open, lets the caller
 * act on the outbox while it hangs, and only then lets the download land.
 * This is the real race, not an approximation of it: the pass genuinely is
 * sitting inside `listCards` at the moment the user saves the card.
 */
async function runPassWithDownloadHeldOpen(options: {
  outbox: ReturnType<typeof makeFakeOutbox>
  /** What the server's authoritative list contains when the download lands. */
  serverCards: Card[]
  /** The user's action, performed while the download is still in flight. */
  whileDownloading: () => void
  extraDeps?: Partial<SyncPassDeps>
}) {
  const { outbox, serverCards, whileDownloading, extraDeps = {} } = options
  const download = deferred<CardListResult>()
  const downloadStarted = deferred<void>()

  const deps = makeDeps({
    getOutbox: outbox.getOutbox,
    dequeueOp: outbox.dequeueOp,
    listCards: vi.fn(() => {
      downloadStarted.resolve()
      return download.promise
    }),
    ...extraDeps,
  })

  const pass = runSyncPass(deps)
  await downloadStarted.promise
  whileDownloading()
  download.resolve({ ok: true, cards: serverCards })
  const result = await pass
  return { deps, result }
}

describe('DW-51 — a card saved while the server list is downloading (AC-C.1)', () => {
  it('the freshly saved card is not wiped: the pass refuses to replace the local list', async () => {
    // The user has one card in the cloud, presses Save on a second one exactly
    // while the pass is downloading the list. The server's answer knows nothing
    // about the new card — applying it would erase what the user just saw.
    const outbox = makeFakeOutbox()
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue({ kind: 'create', card: FRESH_CARD }),
    })

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('the card the user just saved is still queued afterwards — the skip loses nothing', async () => {
    const outbox = makeFakeOutbox()
    const freshOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    const { deps } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue(freshOp),
    })

    expect(outbox.contents()).toEqual([freshOp])
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    // It is not sent in this pass either — the flush loop had already gone past.
    expect(deps.postCard).not.toHaveBeenCalled()
  })

  it('the skipped pass is not reported as a failure — it drained, it just did not hydrate', async () => {
    const outbox = makeFakeOutbox()
    const { result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue({ kind: 'create', card: FRESH_CARD }),
    })

    expect(result.status).toBe('flushed')
    expect(result.failedCount).toBe(0)
    expect(result.hydrated).toBe(false)
  })

  it('a card saved while an EARLIER card is still being uploaded is also spared', async () => {
    // Same window, one step earlier: the pass is inside the upload of card A and
    // the user saves card B. B is not in the snapshot the pass is flushing, and
    // the server list will not contain it either.
    const firstOp: OutboxOp = { kind: 'create', card: OLD_CARD }
    const outbox = makeFakeOutbox([firstOp])
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      postCard: vi.fn(async () => {
        outbox.enqueue({ kind: 'create', card: FRESH_CARD })
        return { ok: true as const }
      }),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [OLD_CARD] })),
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
    expect(result.flushedCount).toBe(1)
  })

  it('a rating given while the list is downloading also holds the hydration back', async () => {
    // Any pending op, not just a create: hydration overwrites the whole local
    // list, so a rating that has not reached the cloud would be rolled back.
    const outbox = makeFakeOutbox()
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () =>
        outbox.enqueue({ kind: 'review', id: OLD_CARD.id, state: REVIEW_STATE }),
    })

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })
})

describe('DW-51 — a card deleted while the server list is downloading (AC-C.2)', () => {
  it('the deleted card does not flicker back: the server list is not applied', async () => {
    // The user presses Delete while the pass is downloading. The server still
    // has the card — writing that list back would resurrect it on screen.
    const outbox = makeFakeOutbox()
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue({ kind: 'delete', id: OLD_CARD.id }),
    })

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('the delete is still queued, so the next pass really removes it from the cloud', async () => {
    const outbox = makeFakeOutbox()
    const deleteOp: OutboxOp = { kind: 'delete', id: OLD_CARD.id }
    const { deps } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue(deleteOp),
    })

    expect(outbox.contents()).toEqual([deleteOp])
    expect(deps.deleteCard).not.toHaveBeenCalled()
  })
})

describe('DW-51 — the mechanism is a second look at the outbox (AC-C.3)', () => {
  it('the outbox is read again AFTER the download and before anything is written locally', async () => {
    const outbox = makeFakeOutbox()
    const order: string[] = []
    const download = deferred<CardListResult>()
    const downloadStarted = deferred<void>()

    const deps = makeDeps({
      getOutbox: vi.fn(async () => {
        order.push('read outbox')
        return outbox.contents()
      }),
      dequeueOp: outbox.dequeueOp,
      listCards: vi.fn(() => {
        order.push('download list')
        downloadStarted.resolve()
        return download.promise
      }),
      applyHydration: vi.fn(async () => {
        order.push('replace local list')
      }),
    })

    const pass = runSyncPass(deps)
    await downloadStarted.promise
    outbox.enqueue({ kind: 'create', card: FRESH_CARD })
    download.resolve({ ok: true, cards: [OLD_CARD] })
    await pass

    // Two reads, the second one after the download — that second read is the
    // entire fix. The local list is never replaced in this pass.
    expect(order).toEqual(['read outbox', 'download list', 'read outbox'])
    expect(deps.getOutbox).toHaveBeenCalledTimes(2)
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })

  it('an outbox that is still empty at the second look lets the hydration through, as before', async () => {
    // The quiet, ordinary case: nobody touched anything during the download, so
    // the fix must be invisible and the cloud list must land locally.
    const outbox = makeFakeOutbox()
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => {
        /* the user does nothing */
      },
    })

    expect(deps.applyHydration).toHaveBeenCalledWith([OLD_CARD])
    expect(result.hydrated).toBe(true)
    expect(result.status).toBe('flushed')
  })

  it('the skip is reported honestly to the caller as hydrated: false', async () => {
    const outbox = makeFakeOutbox()
    const { result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue({ kind: 'create', card: FRESH_CARD }),
    })

    // The worker uses this flag to decide what it knows about the cloud; a pass
    // that skipped must not claim it refreshed anything.
    expect(result.hydrated).toBe(false)
  })
})

describe('DW-51 — the next pass finishes the job (AC-C.4)', () => {
  it('the card saved mid-download reaches the cloud on the next pass, and only then does the list refresh', async () => {
    // Pass 1: the user saves while the download is in flight → skip.
    const outbox = makeFakeOutbox()
    const freshOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    const first = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue(freshOp),
    })
    expect(first.result.hydrated).toBe(false)
    expect(outbox.contents()).toEqual([freshOp])

    // Pass 2: nothing new happens; the queued card goes up, the outbox drains,
    // and the list that comes back now contains the user's card.
    const order: string[] = []
    const second = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: vi.fn(async (op: OutboxOp) => {
        order.push('dequeue')
        await outbox.dequeueOp(op)
      }),
      postCard: vi.fn(async () => {
        order.push('upload')
        return { ok: true as const }
      }),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [OLD_CARD, FRESH_CARD] })),
      applyHydration: vi.fn(async () => {
        order.push('replace local list')
      }),
    })
    const result = await runSyncPass(second)

    expect(order).toEqual(['upload', 'dequeue', 'replace local list'])
    expect(second.applyHydration).toHaveBeenCalledWith([OLD_CARD, FRESH_CARD])
    expect(result.hydrated).toBe(true)
    expect(result.flushedCount).toBe(1)
    expect(outbox.contents()).toEqual([])
  })

  it('the delete made mid-download is carried out on the next pass and the card stays gone', async () => {
    const outbox = makeFakeOutbox()
    const deleteOp: OutboxOp = { kind: 'delete', id: OLD_CARD.id }
    const first = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue(deleteOp),
    })
    expect(first.result.hydrated).toBe(false)

    const second = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      // The server has now honoured the delete, so its list is empty.
      listCards: vi.fn(async () => ({ ok: true as const, cards: [] })),
    })
    const result = await runSyncPass(second)

    expect(second.deleteCard).toHaveBeenCalledWith(SESSION.accessToken, OLD_CARD.id)
    expect(second.applyHydration).toHaveBeenCalledWith([])
    expect(result.hydrated).toBe(true)
  })

  it('a skipped pass does not latch: with the outbox drained the very next pass hydrates', async () => {
    const outbox = makeFakeOutbox()
    const freshOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue(freshOp),
    })

    const second = makeDeps({ getOutbox: outbox.getOutbox, dequeueOp: outbox.dequeueOp })
    const result = await runSyncPass(second)

    expect(result.hydrated).toBe(true)
  })
})

describe('DW-51 — nothing load-bearing regresses (AC-C.5)', () => {
  it('an ordinary pass with an empty outbox still replaces the local list with the cloud list', async () => {
    const outbox = makeFakeOutbox()
    const deps = makeDeps({ getOutbox: outbox.getOutbox, dequeueOp: outbox.dequeueOp })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).toHaveBeenCalledWith([OLD_CARD])
    expect(result.hydrated).toBe(true)
  })

  it('a queued card that uploads cleanly still hydrates in the SAME pass — upload, dequeue, then refresh', async () => {
    // The commonest real pass. The op that was in the outbox at the start is
    // gone by the time of the second look, so it must not hold anything back.
    const createOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    const outbox = makeFakeOutbox([createOp])
    const order: string[] = []
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: vi.fn(async (op: OutboxOp) => {
        order.push('dequeue')
        await outbox.dequeueOp(op)
      }),
      postCard: vi.fn(async () => {
        order.push('upload')
        return { ok: true as const }
      }),
      applyHydration: vi.fn(async () => {
        order.push('replace local list')
      }),
    })

    const result = await runSyncPass(deps)

    expect(order).toEqual(['upload', 'dequeue', 'replace local list'])
    expect(result.hydrated).toBe(true)
    expect(result.flushedCount).toBe(1)
  })

  it('align-on-403 survives: a card the server refuses at the free limit is dropped and the list still refreshes', async () => {
    // The server rejects the create because the free 100-card cap is full. The
    // op is dropped, so the outbox is empty at the second look — the hydration
    // MUST still happen, because that is the only thing that reconciles the
    // rejected card away and turns the limit notice on.
    const createOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    const outbox = makeFakeOutbox([createOp])
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      postCard: vi.fn(async () => ({ ok: false as const, code: 'limit_reached' as const })),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [OLD_CARD] })),
    })

    const result = await runSyncPass(deps)

    expect(deps.dequeueOp).toHaveBeenCalledWith(createOp)
    expect(result.failedCount).toBe(0)
    expect(deps.applyHydration).toHaveBeenCalledWith([OLD_CARD])
    expect(result.hydrated).toBe(true)
  })

  it('a rating the server cannot find is dropped and the refresh still happens', async () => {
    const reviewOp: OutboxOp = { kind: 'review', id: OLD_CARD.id, state: REVIEW_STATE }
    const outbox = makeFakeOutbox([reviewOp])
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      postReview: vi.fn(async () => ({ ok: false as const, code: 'not_found' as const })),
    })

    const result = await runSyncPass(deps)

    expect(deps.dequeueOp).toHaveBeenCalledWith(reviewOp)
    expect(result.hydrated).toBe(true)
  })

  it('a card that failed to upload still blocks the refresh, exactly as before', async () => {
    const createOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    const outbox = makeFakeOutbox([createOp])
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      postCard: vi.fn(async () => ({ ok: false as const, code: 'service_unavailable' as const })),
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
    expect(result.hydrated).toBe(false)
    expect(result.status).toBe('partial')
  })

  it('a failed upload also means the card list is never downloaded — no wasted traffic', async () => {
    // Pre-existing behaviour: the drain gate sits BEFORE the download, so a pass
    // that cannot hydrate does not pay for a list it would throw away.
    const createOp: OutboxOp = { kind: 'create', card: FRESH_CARD }
    const outbox = makeFakeOutbox([createOp])
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      postCard: vi.fn(async () => ({ ok: false as const, code: 'network_error' as const })),
    })

    await runSyncPass(deps)

    expect(deps.listCards).not.toHaveBeenCalled()
  })

  it('a download that fails leaves the local list alone', async () => {
    const outbox = makeFakeOutbox()
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      listCards: vi.fn(async () => ({ ok: false as const, code: 'network_error' as const })),
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('a pass with nobody signed in is still inactive and touches nothing', async () => {
    const outbox = makeFakeOutbox()
    const deps = makeDeps({
      getSession: vi.fn(async () => null),
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
    })

    const result = await runSyncPass(deps)

    expect(result.status).toBe('inactive')
    expect(deps.listCards).not.toHaveBeenCalled()
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })
})

describe('DW-51 — the sign-out guard and the outbox guard are two different guards (AC-C.5, DW-49)', () => {
  it('a Sign out landing during the download still drops the write, even with a completely empty outbox', async () => {
    // The empty outbox is the point: the new check is satisfied, so if the
    // download still lands locally it means the sign-out guard was lost.
    const outbox = makeFakeOutbox()
    let epoch = 0
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => {
        epoch += 1 // the user pressed Sign out
      },
      extraDeps: { getSignOutEpoch: () => epoch },
    })

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
    // Premise check: the outbox really was empty, so only the sign-out guard
    // can be what stopped this write.
    expect(outbox.contents()).toEqual([])
  })

  it('a card saved during the download stops the write even though NO sign-out happened', async () => {
    // The mirror premise check: the epoch never moves, so only the new outbox
    // check can be what stopped this write. The two guards are independent.
    const outbox = makeFakeOutbox()
    const epochReads: number[] = []
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => outbox.enqueue({ kind: 'create', card: FRESH_CARD }),
      extraDeps: {
        getSignOutEpoch: () => {
          epochReads.push(0)
          return 0
        },
      },
    })

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
    expect(new Set(epochReads)).toEqual(new Set([0]))
  })

  it('a Sign out AND a card saved in the same window: still nothing is written locally', async () => {
    const outbox = makeFakeOutbox()
    let epoch = 3
    const { deps, result } = await runPassWithDownloadHeldOpen({
      outbox,
      serverCards: [OLD_CARD],
      whileDownloading: () => {
        outbox.enqueue({ kind: 'create', card: FRESH_CARD })
        epoch += 1
      },
      extraDeps: { getSignOutEpoch: () => epoch },
    })

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('sign-outs from before the pass do not block it — with a quiet outbox the pass hydrates', async () => {
    const outbox = makeFakeOutbox()
    const deps = makeDeps({
      getOutbox: outbox.getOutbox,
      dequeueOp: outbox.dequeueOp,
      getSignOutEpoch: () => 7,
    })

    const result = await runSyncPass(deps)

    expect(deps.applyHydration).toHaveBeenCalledWith([OLD_CARD])
    expect(result.hydrated).toBe(true)
  })
})
