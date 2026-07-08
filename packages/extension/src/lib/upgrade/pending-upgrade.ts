// One-shot, in-memory pending-upgrade intent (Story 4.2, AC4/AC11). [Decided — Lev,
// 2026-07-07: in-memory one-shot, NOT worker-persisted.]
//
// When a signed-out user clicks Upgrade the worker can't build the Payment Link
// (no session.user.id yet) — it opens the auth page instead and returns
// `signed-out`. The initiating tab records this intent; the sidebar re-issues the
// upgrade EXACTLY ONCE when it next sees `auth/session-changed` (the user signed
// in), then clears it.
//
// Module-level state = one instance per content-script context (i.e. per YouTube
// tab). It survives the Vue app re-mounting across a YouTube SPA navigation, and is
// discarded on a full page reload / tab close. If the initiating tab is closed
// before sign-in completes, the intent is simply lost (graceful degradation — the
// user clicks Go Pro once, now signed in).
//
// Accepted residual (code review 2026-07-07, Lev): because the flag survives SPA
// navigation, if a signed-out user clicks Upgrade, abandons the auth page WITHOUT
// signing in, then later signs in for an unrelated reason in the SAME tab context,
// the leftover intent re-issues once and a Payment Link tab opens unexpectedly.
// This is intentionally NOT guarded: the outcome is a Stripe CHECKOUT page (not a
// charge — nobody pays without entering card details and confirming), so worst case
// is a stray closeable tab. Every guard considered (TTL, clear-on-return) either
// adds a heuristic with its own failure mode or races the legit continuation, which
// is not worth it for a harmless, rare edge. See considerations T-48.
let pending = false

export function setPendingUpgrade(): void {
  pending = true
}

// Reads AND clears the flag (one-shot). Returns whether an upgrade was pending.
export function consumePendingUpgrade(): boolean {
  const was = pending
  pending = false
  return was
}
