import type { YouTubePlayerAdapter } from '../adapters/youtube-player-adapter'

// DD-20 — the single mount-readiness boundary. The content script waits for
// YouTube's own UI for the page to be present before it paints its surfaces, so
// nothing flashes in early and then jumps or vanishes (UN-62, SRS §4.16, AC-84).
//
// This module is plain TS (no Vue, no DOM at import time): `createSettleGate`
// holds the timing logic with injectable probes so it unit-tests with fake
// timers, and `whenYouTubeSettled` binds the real adapter + document probes and
// owns the per-surface latch.

export type SettleSurface = 'watch' | 'dashboard'

// How the wait ended — informational (the caller mounts regardless of which):
//   'signal'        — YouTube's per-surface marker appeared (player root / masthead)
//   'page-complete' — the marker never came, but document.readyState hit 'complete'
//   'timeout'       — neither happened within the hard ceiling; mount anyway (never fail to appear)
export type SettleOutcome = 'signal' | 'page-complete' | 'timeout'

// The signal is polled (not observed) — bounded by the timeout, trivially testable
// with fake timers, and 100 ms is imperceptible against first paint.
export const SETTLE_POLL_MS = 100
// Hard backstop: the extension must ALWAYS appear, even on an unrecognized YouTube
// layout where no marker ever shows (T-60). Above NO_SUBS_SETTLE_MS (4 s) to give a
// slow connection room, small enough that a user never reads it as broken.
export const SETTLE_TIMEOUT_MS = 5000

// Per-surface in-memory latch. A JS module persists across Vue app re-mounts within
// ONE document (SPA navigation rebuilds the app, not the module) but is re-created on
// a full page reload — the same lifetime the DD-17 ReplayLatch relies on. So once a
// surface has settled, its later remounts mount immediately and the UI never re-hides
// on navigation. It is PER SURFACE, not per document: the home→first-watch transition
// must still wait for the player, so the dashboard latch cannot unlock the watch mount.
const settledSurfaces = new Set<SettleSurface>()

// Test-only: drop the latch between cases so module state doesn't leak across tests.
export function resetSettleLatchForTests(): void {
  settledSurfaces.clear()
}

export interface SettleGateOptions {
  // True once YouTube's per-surface marker is present.
  signal: () => boolean
  // True once the document has finished loading (readyState === 'complete').
  isComplete: () => boolean
  pollMs?: number
  timeoutMs?: number
}

// Pure timing core: resolves on the FIRST of signal → page-complete → timeout.
// The signal is checked synchronously before any timer is scheduled, so a page
// that is already settled (the common case, and every static e2e fixture) resolves
// in a microtask with no timer at all.
export function createSettleGate(opts: SettleGateOptions): Promise<SettleOutcome> {
  const { signal, isComplete } = opts
  const pollMs = opts.pollMs ?? SETTLE_POLL_MS
  const timeoutMs = opts.timeoutMs ?? SETTLE_TIMEOUT_MS

  return new Promise<SettleOutcome>((resolve) => {
    // Synchronous fast paths — signal wins over page-complete.
    if (signal()) return resolve('signal')
    if (isComplete()) return resolve('page-complete')

    let poll: ReturnType<typeof setInterval> | null = null
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (outcome: SettleOutcome) => {
      if (poll !== null) clearInterval(poll)
      if (timer !== null) clearTimeout(timer)
      poll = null
      timer = null
      resolve(outcome)
    }

    poll = setInterval(() => {
      if (signal()) finish('signal')
      else if (isComplete()) finish('page-complete')
    }, pollMs)

    timer = setTimeout(() => finish('timeout'), timeoutMs)
  })
}

// The seam the mount boundary calls. Resolves immediately if this surface has
// already settled in this document (latch); otherwise waits on the surface's own
// signal and records the latch on resolve.
export function whenYouTubeSettled(
  surface: SettleSurface,
  adapter: Pick<YouTubePlayerAdapter, 'getPlayerRoot' | 'isMastheadRendered'>,
): Promise<SettleOutcome> {
  if (settledSurfaces.has(surface)) return Promise.resolve('signal')

  const signal =
    surface === 'watch'
      ? () => adapter.getPlayerRoot() !== null
      : () => adapter.isMastheadRendered()
  const isComplete = () => document.readyState === 'complete'

  return createSettleGate({ signal, isComplete }).then((outcome) => {
    settledSurfaces.add(surface)
    return outcome
  })
}
