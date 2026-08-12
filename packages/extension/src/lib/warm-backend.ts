// Two throwaway requests that boot the backend while the learner is still busy with
// something else, so a Cloud Run cold start happens IN PARALLEL with what they are doing
// instead of in front of the thing they asked for.
//
// Production runs with min instances 0, and DW-62 measured what that costs against the
// live service after roughly an idle hour: 3409 ms cold against 85 ms warm. Two budgets
// lose to that number outright, and neither loss reports itself — the deploy is green and
// the logs are clean:
//
//   • DW-67 (review). The review card allows PLAYER_READY_TIMEOUT_MS (lib/tuning.ts §3 —
//     6 s at the time this was measured) for the relay page PLUS YouTube's embed inside
//     it before dropping to a silent text-only card
//     (AC-18, DD-27, T-65). The boot alone eats over half of a budget that must still
//     cover an embed routinely needing 1–3 s, in the one feature whose whole point is
//     listening. Warmed from the start screen: between "Review" being pressed and the
//     first card appearing, the learner spends several seconds choosing a session size.
//
//   • DW-68 (translation). NFR4 allows 2 s IN TOTAL for a fresh translation, so the first
//     phrase of an evening misses the requirement on the container boot alone, before
//     Google Translate is even called. The learner watches the capture popup sit on
//     "Translating…" for four or five seconds and then sees the rest of the session behave
//     normally — slow exactly where a first impression forms. There is no equivalent gap
//     inside the capture flow to warm from (nothing happens before the first phrase is
//     captured), so the warm-up hangs off the moment BEFORE it: the subtitle strip
//     becoming active for a video. That moment means the learner is on a video where
//     capturing is possible at all, and it lands seconds ahead of any possible click.
//
// The cost of the DW-68 trigger, stated rather than glossed over: somebody who only ever
// WATCHES — never selects a phrase, never translates anything — still wakes the backend,
// once per captioned video they watch. On the free tier that is free, but it is spend for
// nothing, and it is the price of not having a cheaper signal that a capture is coming.
// (Warming on every watch-page load was the cruder option and costs strictly more; a paid
// `--min-instances=1` removes both cold paths and makes this whole file unnecessary —
// DELIVERY §5.4 keeps it on the table.)
//
// Both are warm-ups, NOT dependencies. Nothing awaits them and every failure is swallowed:
// if a request never lands, the review and the translation must behave exactly as they do
// today. A warm-up able to delay or break either would be a worse bug than the cold start
// it exists to hide.
import { BACKEND_URL, REVIEW_RELAY_URL } from './config'

// The review card frames THIS page, so warming it warms the path the card actually takes —
// not merely the container behind it.
const RELAY_URL = REVIEW_RELAY_URL

// `/health` depends on nothing — no auth, no services, no store (packages/backend/src/
// http/routes/health.ts) — so it is the cheapest honest way to say "wake up" to the exact
// origin `POST /translate` will hit. Deliberately NOT REVIEW_RELAY_URL, even though that
// defaults to this same origin: config.ts anticipates the relay moving to a CDN on its own
// host, and the e2e and manual-test builds already point it somewhere else. Warming a host
// that is not the translation backend would leave DW-68 silently unfixed.
const TRANSLATE_URL = `${BACKEND_URL}/health`

// --- The latches --------------------------------------------------------------
// Two different shapes, because the two triggers have two different rhythms.
//
// The review opens once or twice in a sitting, so ANY wake of its origin already covers
// it — that is the original DW-67 latch, unchanged. A timer-based re-warm was considered
// and rejected: it would have to guess Cloud Run's idle-scaledown window, which is not
// ours to know and would change under us. The latch dies with the document, a close enough
// approximation of "this sitting" — the same lifetime the DD-20 settle latch and the DD-17
// ReplayLatch rely on.
//
// The strip, by contrast, RECURS: a YouTube tab lives for hours across many videos, so a
// once-per-document latch would warm on the first video and never again, and by video five
// the container may have scaled back to zero. Latching per videoId fits the trigger, since
// the trigger itself recurs per video — and it re-warms as the person moves between videos
// without anyone having to guess at the scaledown window. One slot rather than a set:
// coming back to a video watched earlier in the sitting SHOULD warm again, because that
// return is itself a fresh "the learner is about to capture here" signal.
//
// Keyed by ORIGIN rather than by a single "we warmed once" boolean so that the review's
// latch is honestly deduplicated against the strip's: a review opened moments after a strip
// appeared must not fire a second request at a container the strip already woke. In every
// build where the relay and the backend are one Cloud Run service (production today) that
// is exactly what happens; in the builds where they are two hosts (e2e, manual test) the
// origins differ and both fire, which is also correct. The dedupe is therefore true by
// construction instead of by assumption.
const wokenOrigins = new Set<string>()
let warmedVideoId: string | null = null

// Test-only: drop the latches between cases so module state doesn't leak across tests.
export function resetBackendWarmupForTests(): void {
  wokenOrigins.clear()
  warmedVideoId = null
}

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    // A malformed URL from a broken build: fall back to the raw string so the latch still
    // deduplicates something rather than throwing on the way to a request that would fail
    // anyway.
    return url
  }
}

function wake(url: string): void {
  wokenOrigins.add(originOf(url))
  try {
    void globalThis
      .fetch(url, {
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
        // noisy on. Review and capture behave identically whether this landed or not.
      })
  } catch {
    // A synchronous throw (a malformed URL in a broken build) must not take the session
    // down with it — the card degrades to text-only and the translation is merely slow,
    // as both already would be.
  }
}

/**
 * Fire the relay warm-up when the review start screen opens (DW-67). At most once per
 * origin per document, and skipped outright when the strip warm-up already woke that
 * origin. Returns nothing on purpose — there is no promise to await, because no caller may
 * ever be tempted to wait on it.
 */
export function warmForReview(): void {
  if (wokenOrigins.has(originOf(RELAY_URL))) return
  wake(RELAY_URL)
}

/**
 * Fire the backend warm-up when the subtitle strip becomes active for a video (DW-68) —
 * i.e. when the learner is on a video where capturing, and therefore translating, is
 * possible at all.
 *
 * `stripActive` is the strip's own floor (RollingSubtitles' `active`), passed in rather
 * than re-derived here: while an ad plays, the player sits in the mini-player, the stream
 * is live, captions are off, no player is on screen, or the transcript we hold does not
 * belong to the video on screen, the strip yields to YouTube's native line and no capture
 * can be started — so there is nothing to warm for. Returns nothing, for the same reason
 * as above.
 */
export function warmForTranslation(stripActive: boolean, videoId: string): void {
  if (!stripActive || videoId === '') return
  // Latched BEFORE the request goes out, so two transitions in the same tick cannot both
  // fire.
  if (warmedVideoId === videoId) return
  warmedVideoId = videoId
  wake(TRANSLATE_URL)
}
