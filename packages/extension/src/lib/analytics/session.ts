// `session_started` is a property of the PERSON, not of the page (SRS §4.19, DD-32).
//
// The extension remounts on every video change (DD-19), so the obvious placement — a
// mount hook — fires ten times on a ten-video evening and the retention number it
// produces is a count of videos wearing a session's name. Instead one shared
// `lastActivityAt` lives in `local:analyticsSession`, every surface-declaring context
// stamps it, and this pure function decides when the window has lapsed.
//
// Two consequences fall out of the timestamp being in shared storage rather than in
// each tab, and both are the point: a second open tab reads the first tab's fresh
// stamp and starts no session of its own, and a tab left open for hours with no
// remount still opens a new session on the first thing the person does — which a
// mount-time hook could not see at all.
//
// How long the idle window is, is tuned in lib/tuning.ts (§9).

import { ANALYTICS_SESSION_IDLE_MS } from '../tuning'

/**
 * True when `lastActivityAt` is absent or older than ANALYTICS_SESSION_IDLE_MS before
 * `now`.
 *
 * A `lastActivityAt` in the FUTURE (a machine whose clock was wound back, or two
 * contexts with skewed clocks) yields false: the window has not lapsed, so no session
 * opens. That is the conservative direction — a missed session start is a gap in the
 * data, a spurious one is a wrong number that looks right.
 */
export function isNewSession(lastActivityAt: number | null, now: number): boolean {
  if (lastActivityAt === null || !Number.isFinite(lastActivityAt)) return true
  return now - lastActivityAt > ANALYTICS_SESSION_IDLE_MS
}
