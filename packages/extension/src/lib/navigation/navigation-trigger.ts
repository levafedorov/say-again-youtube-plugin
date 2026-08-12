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
//
// How long the watchdog waits for the native event once the poll has seen a new URL is
// tuned in lib/tuning.ts (§7).

import { NATIVE_NAV_GRACE_MS } from '../tuning'

export type NavTriggerSource = 'native' | 'fallback'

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
