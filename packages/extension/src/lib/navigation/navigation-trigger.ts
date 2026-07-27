// DD-22 — the single navigation trigger, fed by two sources.
//
// PRIMARY is YouTube's own `yt-navigate-finish` (NavigationSource): exactly one
// event per real navigation, none for same-video URL churn. WATCHDOG is WXT's
// `wxt:locationchange` — a 1 s poll of `location.href` — which is left permanently
// armed rather than switched off, so if YouTube ever renames or drops the event the
// extension keeps routing navigation, just ~3 s later instead of instantly. There is
// no build flag and no user-facing switch: a flag cannot help someone already running
// a shipped build, and the codebase deliberately ships no production escape hatches.
//
// Plain TS with injectable feeds and no DOM at import time, so the timing is
// unit-testable with fake timers — the same shape as `createSettleGate` (DD-20).

export type NavTriggerSource = 'native' | 'fallback'

// How long the watchdog waits for the native event once the poll has seen a new URL.
//
// Measured live on youtube.com (2026-07-24): YouTube changes the URL 0.3–1.1 s BEFORE
// it fires `yt-navigate-finish`, so the poll routinely notices a navigation first. The
// grace must outlast that gap, or a healthy navigation would route twice — once early
// through the watchdog and again on the real event. 2 s is roughly twice the observed
// worst case while bounding degraded-mode latency at poll (≤1 s) + grace ≈ 3 s.
//
// Getting this too SHORT degrades to today's behavior (an extra teardown+remount that
// the mount counter absorbs), not to a broken one — the failure is graceful by design.
export const NATIVE_NAV_GRACE_MS = 2000

export interface NavigationTriggerOptions {
  /** Called once per navigation the extension should act on, with the source that won. */
  onNavigate: (url: string, source: NavTriggerSource) => void
  graceMs?: number
}

export interface NavigationTrigger {
  /** Feed: the platform's native "navigation finished" event was observed. */
  native(url: string): void
  /** Feed: the URL poll observed a change. */
  poll(url: string): void
  /** Drop any pending watchdog timer (wire to the content-script context teardown). */
  dispose(): void
}

export function createNavigationTrigger(opts: NavigationTriggerOptions): NavigationTrigger {
  const { onNavigate } = opts
  const graceMs = opts.graceMs ?? NATIVE_NAV_GRACE_MS

  // The last URL handed to onNavigate, from either source. Used to swallow the
  // poll's late echo of a navigation the native event already routed.
  let lastEmittedUrl: string | null = null
  let pendingUrl: string | null = null
  let pendingTimer: ReturnType<typeof setTimeout> | null = null

  const cancelPending = () => {
    if (pendingTimer !== null) clearTimeout(pendingTimer)
    pendingTimer = null
    pendingUrl = null
  }

  const emit = (url: string, source: NavTriggerSource) => {
    lastEmittedUrl = url
    onNavigate(url, source)
  }

  return {
    native(url: string) {
      // Cancel unconditionally, even when the pending URL differs: the newest
      // navigation wins, and a stale watchdog firing afterwards would route the
      // page we have already left.
      cancelPending()
      // Always emit, even for a URL just emitted — the native event is the
      // authoritative signal, and a repeat is absorbed by the caller's guards.
      emit(url, 'native')
    },

    poll(url: string) {
      // The normal healthy case: the native event routed this navigation up to a
      // second ago and the poll is only now catching up. Nothing to do.
      if (url === lastEmittedUrl) return
      // A newer URL supersedes whatever was waiting — only the latest matters.
      cancelPending()
      pendingUrl = url
      pendingTimer = setTimeout(() => {
        const target = pendingUrl as string
        pendingTimer = null
        pendingUrl = null
        emit(target, 'fallback')
      }, graceMs)
    },

    dispose: cancelPending,
  }
}
