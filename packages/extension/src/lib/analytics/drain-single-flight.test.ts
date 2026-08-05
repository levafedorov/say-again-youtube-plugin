import { describe, it, expect, vi } from 'vitest'

// The single-flight guard on the worker's flush (defect 3, found by the e2e stage on
// 2026-08-02: two seeded events, an ingest endpoint recovering from a 503, and FOUR
// events forwarded).
//
// This is deliberately a unit test and deliberately not an e2e one. Whether the two
// triggers actually overlap in a browser depends on alarm timing, and a red that comes
// and goes with machine load teaches people to re-run instead of read. Here the clock is
// a promise this file resolves by hand, so the overlap is not a race — it is the setup.
//
// What it protects is the second FORWARD, not a second counted event — and the note that
// used to stand here had that backwards (corrected 2026-08-03). `takeBatch` is a peek
// (AC-106 requires that — nothing may leave the queue before the backend has taken it), so
// two overlapping drains read the same head of the queue, neither can see the other, and
// both send it. Both carry the SAME stored `uuid`, minted once at `track()` time, so the
// vendor discards the duplicate (AC-106, DD-32): delivery is lossy and at-least-once,
// never at-most-once, and this is the case that uuid exists for. What the overlap really
// costs is twice the requests to our own backend and to the vendor, concentrated on outage
// recoveries, plus a reliance on the vendor's de-duplication that `T-70` says we should
// not lean on harder than we must.
import { createAnalyticsFlusher, type FlushDeps } from './drain'
import type { AnalyticsEvent } from '@say-again/shared'

const INSTALL_ID = 'f3a1c9d2-4b6e-4f21-9c7d-1e2b3c4d5e6f'
const BASE = 'https://api.say-again.app'

const ev = (n: number): AnalyticsEvent => ({
  name: 'phrase_replayed',
  props: { surface: 'capture_popup' },
  at: new Date(1_700_000_000_000 + n).toISOString(),
  uuid: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
})

/**
 * A flusher whose transport is SLOW on purpose: the fetch does not resolve until this
 * rig is told to release it, so a second flush is guaranteed to arrive while the first
 * is still in the air. That window is the whole subject of the test.
 */
function rig(opts: { queue?: AnalyticsEvent[]; remainingAfterDrop?: number; batchCap?: number } = {}) {
  let queue = opts.queue ?? [ev(1), ev(2)]
  const remainingAfterDrop = opts.remainingAfterDrop ?? 0
  const batchCap = opts.batchCap ?? 50

  let release!: () => void
  const inFlight = new Promise<void>((resolve) => { release = resolve })

  const fetchCalls: string[] = []
  const fetchImpl = vi.fn(async (url: unknown, init?: RequestInit) => {
    fetchCalls.push(String(url))
    await inFlight
    return new Response(null, { status: 204 })
  }) as unknown as typeof globalThis.fetch

  const takeBatch = vi.fn(async (o: { now: number; limit: number }) =>
    queue.slice(0, Math.min(o.limit, batchCap)),
  )
  const dropSent = vi.fn(async (count: number) => {
    queue = queue.slice(count)
    return remainingAfterDrop
  })
  const armRetry = vi.fn(async () => {})
  const clearRetry = vi.fn(async () => {})

  const deps: FlushDeps = {
    fetch: fetchImpl,
    baseUrl: BASE,
    getInstallId: async () => INSTALL_ID,
    takeBatch,
    dropSent,
    getQueueSize: async () => queue.length,
    armRetry,
    clearRetry,
    // This file is about the single-flight guard, not about consent (item B4), so every
    // case here runs as a Chrome build does: the manifest declares no data collection, so
    // there is nothing to consent to and the gate lets everything through.
    isCollectionAllowed: async () => true,
  }

  return { flush: createAnalyticsFlusher(deps), fetchCalls, takeBatch, dropSent, armRetry, clearRetry, release }
}

/** Let every already-queued microtask run, so a suppressed call has genuinely returned. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('the drain is single-flight: two overlapping flushes send one batch, not two (DD-32, SRS §4.19)', () => {
  it('a save and the retry alarm landing together produce ONE request, not two', async () => {
    const r = rig()

    // The exact overlap the harness measured: the recovery drain is in the air when the
    // flush alarm fires.
    const first = r.flush()
    await settle()
    const second = r.flush()
    await settle()

    // Before anything is released, the second call must already have given up.
    expect(r.fetchCalls).toHaveLength(1)

    r.release()
    await Promise.all([first, second])

    expect(r.fetchCalls, `the backend was called ${r.fetchCalls.length} times for one batch`).toEqual([
      `${BASE}/a/e`,
    ])
    // And the queue was read once, so the same head was never cut twice.
    expect(r.takeBatch).toHaveBeenCalledTimes(1)
    expect(r.dropSent).toHaveBeenCalledTimes(1)
  })

  it('three overlapping triggers still produce one request', async () => {
    const r = rig()

    const all = [r.flush(), r.flush(), r.flush()]
    await settle()
    expect(r.fetchCalls).toHaveLength(1)

    r.release()
    await Promise.all(all)

    expect(r.fetchCalls).toHaveLength(1)
  })

  it('the guard is not sticky: the next trigger after one finishes drains normally', async () => {
    // Four queued events but only two fit a batch, so there is genuinely a second
    // drain's worth of work waiting when the first one ends.
    const r = rig({ queue: [ev(1), ev(2), ev(3), ev(4)], batchCap: 2, remainingAfterDrop: 2 })

    const first = r.flush()
    r.release()
    await first

    await r.flush()

    expect(r.fetchCalls).toHaveLength(2)
    expect(r.takeBatch).toHaveBeenCalledTimes(2)
  })
})

describe('a suppressed call touches no alarm — both decisions belong to the drain that ran', () => {
  it('does not clear the alarm the in-flight drain is about to need', async () => {
    // The drain that is running will leave a remainder, so it must ARM. A suppressed
    // caller that cleared on its own way out would disarm the retry the queue depends on.
    const r = rig({ remainingAfterDrop: 7 })

    const first = r.flush()
    await settle()
    const second = r.flush()
    await settle()

    expect(r.clearRetry).not.toHaveBeenCalled()
    expect(r.armRetry).not.toHaveBeenCalled()

    r.release()
    await Promise.all([first, second])

    expect(r.armRetry).toHaveBeenCalledTimes(1)
    expect(r.clearRetry).not.toHaveBeenCalled()
  })

  it('does not leave the alarm armed for ever once the queue empties', async () => {
    const r = rig({ remainingAfterDrop: 0 })

    const first = r.flush()
    await settle()
    const second = r.flush()
    r.release()
    await Promise.all([first, second])

    expect(r.clearRetry).toHaveBeenCalledTimes(1)
    expect(r.armRetry).not.toHaveBeenCalled()
  })
})

describe('the flush can never break the worker (AC-107)', () => {
  it('a storage failure inside the drain neither rejects nor wedges the guard', async () => {
    const boom = vi.fn(async () => { throw new Error('storage is gone') })
    const armRetry = vi.fn(async () => {})
    const clearRetry = vi.fn(async () => {})
    const flush = createAnalyticsFlusher({
      fetch: (async () => new Response(null, { status: 204 })) as unknown as typeof globalThis.fetch,
      baseUrl: BASE,
      getInstallId: async () => INSTALL_ID,
      takeBatch: boom,
      dropSent: async () => 0,
      getQueueSize: async () => 0,
      armRetry,
      clearRetry,
      isCollectionAllowed: async () => true,
    })

    await expect(flush()).resolves.toBeUndefined()
    // The guard released, so the next wake still tries.
    await expect(flush()).resolves.toBeUndefined()
    expect(boom).toHaveBeenCalledTimes(2)
  })

  it('an alarm call that throws does not reject and does not wedge the guard', async () => {
    const takeBatch = vi.fn(async () => [ev(1)])
    const flush = createAnalyticsFlusher({
      fetch: (async () => new Response(null, { status: 204 })) as unknown as typeof globalThis.fetch,
      baseUrl: BASE,
      getInstallId: async () => INSTALL_ID,
      takeBatch,
      dropSent: async () => 0,
      getQueueSize: async () => 0,
      armRetry: async () => {},
      clearRetry: async () => { throw new Error('alarms unavailable') },
      isCollectionAllowed: async () => true,
    })

    await expect(flush()).resolves.toBeUndefined()
    await expect(flush()).resolves.toBeUndefined()
    expect(takeBatch).toHaveBeenCalledTimes(2)
  })
})
