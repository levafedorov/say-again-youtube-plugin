// Acceptance tests for DW-147 / batch `throttle-bulk-billing` item 2, criterion B3 —
// the FOURTH hydrate guard: hydration does not run while a card upload is known to be
// outstanding.
//
// Written from the acceptance criteria and the "Public interface" block in the batch
// journal; the implementation on `fix/bulk-upload-capacity` was not read (§13.6).
//
// What this guard is FOR, in the user's terms: someone with sixty saved cards signs in
// for the first time. The bulk upload is refused. If the sign-in pass then hydrates,
// the cloud — which holds nothing — becomes the authoritative card list, and every one
// of those sixty cards disappears from the device. The guard is what stops that.
//
// The three guards that already exist (a non-empty outbox, the DW-51 re-read, the DD-29
// sign-out epoch) are each asserted elsewhere. This file only pins the fourth, plus the
// part that is easy to get wrong: the outbox flush is NOT skipped with it.
//
// ONE test here was added later, after review, and says so where it sits: the race half
// of the fourth guard (a sign-in starting mid-download) was held by no test at all,
// because every fixture answered the flag with a constant.
import { describe, it, expect, vi } from 'vitest'
import { runSyncPass } from './sync-engine'
import type { SyncPassDeps } from './sync-engine'
import type { AuthSession, Card } from '@say-again/shared'
import type { OutboxOp } from '../storage/outbox-repository'

// Written as an intersection so this file compiles before and after the getter is
// added to SyncPassDeps, and never quietly stops passing it.
type Deps = SyncPassDeps & { isUploadPending(): Promise<boolean> }

const SESSION: AuthSession = {
  accessToken: 'test-token',
  refreshToken: 'refresh',
  expiresAt: 9999999999,
  user: { id: 'user-1', email: 'u@example.com' },
}

const CLOUD_CARD: Card = {
  id: 'bbbbbbbb-0000-4000-8000-000000000001',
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

const LOCAL_CARD: Card = { ...CLOUD_CARD, id: 'cccccccc-0000-4000-8000-000000000002' }

function makeDeps(overrides: Partial<Deps> = {}): Deps {
  return {
    getSession: vi.fn(async () => SESSION),
    getOutbox: vi.fn(async () => []),
    dequeueOp: vi.fn(async () => {}),
    postCard: vi.fn(async () => ({ ok: true as const })),
    deleteCard: vi.fn(async () => ({ ok: true as const })),
    postReview: vi.fn(async () => ({ ok: true as const })),
    listCards: vi.fn(async () => ({ ok: true as const, cards: [CLOUD_CARD] })),
    applyHydration: vi.fn(async () => {}),
    getSignOutEpoch: vi.fn(() => 0),
    // No outstanding upload unless a test says so.
    isUploadPending: vi.fn(async () => false),
    ...overrides,
  }
}

/** An outbox that really empties when an op is dequeued (the pass reads it twice). */
function outboxFake(initial: OutboxOp[]) {
  let queue = [...initial]
  return {
    getOutbox: vi.fn(async () => [...queue]),
    dequeueOp: vi.fn(async (op: OutboxOp) => {
      queue = queue.filter((o) => o !== op)
    }),
  }
}

describe('runSyncPass — the fourth hydrate guard: an outstanding card upload (B3)', () => {
  it('does NOT hydrate while an upload is pending, so local cards survive', async () => {
    const deps = makeDeps({ isUploadPending: vi.fn(async () => true) })
    const result = await runSyncPass(deps)
    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
  })

  it('STILL flushes the outbox while an upload is pending — only the hydrate is skipped', async () => {
    // A merge problem must not stall ordinary sync. If the flush were skipped too,
    // every card the user saves after a failed first sign-in would sit in the queue
    // forever and the outbox guard would then block hydration on its own account.
    const op: OutboxOp = { kind: 'create', card: LOCAL_CARD }
    const outbox = outboxFake([op])
    const deps = makeDeps({ ...outbox, isUploadPending: vi.fn(async () => true) })

    const result = await runSyncPass(deps)
    expect(deps.postCard).toHaveBeenCalledWith('test-token', LOCAL_CARD)
    expect(outbox.dequeueOp).toHaveBeenCalledWith(op)
    expect(result.flushedCount).toBe(1)
    expect(result.failedCount).toBe(0)
    expect(result.hydrated).toBe(false)
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })

  it('reports the pass as flushed, not partial — nothing went UP wrong', async () => {
    // `status` describes the UP direction and `hydrated` the DOWN one. Downgrading to
    // 'partial' here would disarm the trailing re-run the worker gates on a successful
    // pass, which is the same mistake the DW-51 skip deliberately avoids.
    const deps = makeDeps({ isUploadPending: vi.fn(async () => true) })
    const result = await runSyncPass(deps)
    expect(result.status).toBe('flushed')
  })

  it('hydrates normally once no upload is outstanding', async () => {
    const deps = makeDeps({ isUploadPending: vi.fn(async () => false) })
    const result = await runSyncPass(deps)
    expect(deps.applyHydration).toHaveBeenCalledWith([CLOUD_CARD])
    expect(result.hydrated).toBe(true)
    expect(result.status).toBe('flushed')
  })

  it('the guard is consulted on EVERY pass, not only on the sign-in one', async () => {
    // DD-41 put the rule inside runSyncPass rather than at the two runSync() call
    // sites precisely so a future caller inherits it without knowing it exists. If
    // the getter is never read, the rule is somewhere else and the next call site
    // will be the one that forgets it.
    const deps = makeDeps()
    await runSyncPass(deps)
    expect(deps.isUploadPending).toHaveBeenCalled()
  })

  it('a failing op AND a pending upload still ends with no hydration', async () => {
    const op: OutboxOp = { kind: 'create', card: LOCAL_CARD }
    const outbox = outboxFake([op])
    const deps = makeDeps({
      ...outbox,
      postCard: vi.fn(async () => ({ ok: false as const, code: 'service_unavailable' as const })),
      isUploadPending: vi.fn(async () => true),
    })
    const result = await runSyncPass(deps)
    expect(result.status).toBe('partial')
    expect(result.hydrated).toBe(false)
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })

  it('a sign-in that STARTS while the card list is downloading still stops the hydration', async () => {
    // Added after review. Every other test in this file — and in every other file that
    // touches this dep — answers `isUploadPending` with a constant, so none of them can
    // tell the two halves of the guard apart: the check before the download (line ~159)
    // and the re-read immediately before the write (line ~219). Disabling the second
    // one alone left the whole extension suite green, which means a future tidy-up
    // could delete it as a duplicate and nothing would notice.
    //
    // This is the case only the second half can catch, in the user's terms: the worker
    // wakes up and starts pulling the card list; while that request is in the air the
    // user signs in on another tab, and the sign-in merge raises the flag before its
    // first chunk goes out. The list now in flight was fetched BEFORE this device's
    // cards were uploaded, so applying it is exactly the DW-147 wipe — and the check
    // above the download passed, because at that moment nothing was pending.
    //
    // Same shape as `sync-engine.hydration-race.test.ts`, which exists for precisely
    // this on the sibling DW-51 outbox guard.
    let resolveDownload!: (value: { ok: true; cards: Card[] }) => void
    const download = new Promise<{ ok: true; cards: Card[] }>((r) => {
      resolveDownload = r
    })
    let downloadStarted!: () => void
    const started = new Promise<void>((r) => {
      downloadStarted = r
    })

    let uploadPending = false
    const deps = makeDeps({
      isUploadPending: vi.fn(async () => uploadPending),
      listCards: vi.fn(() => {
        downloadStarted()
        return download
      }),
    })

    const pass = runSyncPass(deps)
    await started
    // The sign-in merge lands mid-flight and marks the account upload-pending.
    uploadPending = true
    resolveDownload({ ok: true, cards: [CLOUD_CARD] })
    const result = await pass

    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.hydrated).toBe(false)
    // Premise check: the first read really did say "nothing pending" — otherwise the
    // download would never have been attempted and this would be testing the first
    // half of the guard all over again.
    expect(deps.listCards).toHaveBeenCalled()
    expect(deps.isUploadPending).toHaveBeenCalledTimes(2)
  })

  it('an inactive pass (no session) does not hydrate and does not care about the flag', async () => {
    const deps = makeDeps({
      getSession: vi.fn(async () => null),
      isUploadPending: vi.fn(async () => true),
    })
    const result = await runSyncPass(deps)
    expect(result).toEqual({ status: 'inactive', flushedCount: 0, failedCount: 0, hydrated: false })
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })
})
