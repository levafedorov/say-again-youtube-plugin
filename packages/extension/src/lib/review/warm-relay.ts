// DW-67 — boot the backend while the learner is still choosing a session size.
//
// The review card frames the relay page and allows it, PLUS YouTube's embed inside it,
// PLAYER_READY_TIMEOUT_MS = 6 s to report ready before dropping to a silent text-only
// card (AC-18, DD-27, T-65). Production runs on Cloud Run with min instances 0, and the
// measurement behind DW-62 is what turns that budget into a coin flip: after roughly an
// idle hour the relay answered in 3409 ms cold against 85 ms warm, so the container boot
// alone eats over half of a budget that must still cover an embed routinely needing
// 1–3 s. Nothing reports the loss — the deploy is green, the logs are clean, and the only
// symptom is a review card with no audio, in the one feature whose whole point is
// listening. It works in testing and fails for the learner coming back after a break.
//
// The fix needs no infrastructure and no money, only the gap the flow already has:
// between "Review" being pressed and the first card appearing, the learner spends several
// seconds on the start screen picking a session size. A single throwaway request fired
// when THAT screen opens boots the container in parallel, so by the time the card renders
// the relay answers warm. The costlier mitigations (`--min-instances=1`, or a second
// deploy target serving the relay statically) stay on the table in DELIVERY §5.4 if this
// ever proves not to be enough.
//
// It is a warm-up, NOT a dependency. Nothing awaits it and every failure is swallowed:
// if the request never lands, the session must behave exactly as it does today. A
// warm-up able to delay or break the review would be a worse bug than the cold start it
// exists to hide.
//
// Note this does NOT help the first translation of an evening (DW-68) — that path has no
// earlier moment to warm from, and choosing its fix is a product call, not a technical one.
import { REVIEW_RELAY_URL } from '../config'

// One warm-up per content-script lifetime. Opening and closing the review a few times in
// one sitting must not become a burst of requests, and after the first hit the container
// is already up, so a second buys nothing. A timer-based re-warm was considered and
// rejected: it would have to guess Cloud Run's idle-scaledown window, which is not ours
// to know and would change under us. The latch dies with the document, which is a close
// enough approximation of "this sitting" — the same lifetime the DD-20 settle latch and
// the DD-17 ReplayLatch rely on.
let warmed = false

// Test-only: drop the latch between cases so module state doesn't leak across tests.
export function resetRelayWarmupForTests(): void {
  warmed = false
}

/**
 * Fire the relay warm-up, at most once per document. Returns nothing on purpose — there
 * is no promise to await, because no caller may ever be tempted to wait on it.
 */
export function warmReviewRelay(): void {
  // Latched BEFORE the request goes out, so two opens in the same tick cannot both fire.
  if (warmed) return
  warmed = true

  try {
    void globalThis
      .fetch(REVIEW_RELAY_URL, {
        // GET rather than HEAD: the relay is registered GET-only on the backend
        // (packages/backend/src/http/routes/review-player.ts), so a HEAD would be
        // answered by the 404 handler — which boots the container but proves nothing
        // about the path the card actually takes. The body is a few KB of static HTML.
        method: 'GET',
        // The relay is meant to be FRAMED, not fetched, so it carries no CORS headers —
        // and this runs in a content script on youtube.com, which is bound by the page's
        // CORS rules despite our host permission. A default-mode fetch would still reach
        // the origin and still warm the container, but the browser would then reject a
        // response we never wanted and log a CORS error into the user's console. Opaque
        // is exactly the right shape for a request whose answer is irrelevant.
        mode: 'no-cors',
        // The relay ships `Cache-Control: public, max-age=3600`, so without this the
        // browser is entitled to answer from its own cache and never leave the machine —
        // warming nothing, on precisely the returning-learner case this exists for.
        cache: 'no-store',
        // Nothing about a warm-up concerns the user; don't attach their cookies to it.
        credentials: 'omit',
      })
      .catch(() => {
        // Swallowed, and deliberately not even logged: there is no user-visible
        // consequence to report, and this fires on a page we have no business being
        // noisy on. The review behaves identically whether this landed or not.
      })
  } catch {
    // A synchronous throw (a malformed REVIEW_RELAY_URL in a broken build) must not take
    // the session down with it — the card degrades to text-only, as it already would.
  }
}
