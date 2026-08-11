/**
 * TUNING — the one home for every value a person turns to change how the product looks
 * or feels (DD-38).
 *
 * WHY THIS FILE EXISTS. Not because the constants are many — because they were
 * INVISIBLE. A number drawn from JavaScript has no stylesheet to grep and no screen to
 * inspect, so the only way to find "the margin of the highlighted phrase" was to already
 * know it lived in `use-selection-overlay.ts`. This file removes that prerequisite: one
 * door, one Ctrl-F, one scroll.
 *
 * NOT to be confused with its neighbour `lib/config.ts`. The pair is the design:
 * **`config.ts` is what the BUILD injects** (backend URL, payment link, dev flag —
 * DD §5.5); **`tuning.ts` is what WE CHOSE.**
 *
 * SECTIONS — named for the thing on screen, never for the module a value came from,
 * because the module is exactly what the reader does not know:
 *
 *   §1  The selection highlight on the strip
 *   §2  The subtitle strip
 *   §3  Replay, loop and head-start
 *   §4  How the transcript is cut into lines
 *   §5  How much transcript we hold
 *   §6  Waiting for YouTube to settle
 *   §7  Landing on the saved moment
 *   §8  Notices and flashes
 *   §9  Polls, sessions and short-lived records
 *   §10 Content thresholds
 *
 * HOUSE RULES for this file, so it stays a home and does not become a dumping ground:
 *
 *   • **It imports nothing and has no side effects.** That is a hard property, not a
 *     habit: it is what makes the file safe to import from any entrypoint, including
 *     the background worker and every content script. `tuning.invariants.test.ts`
 *     asserts it by reading this file for `import` statements and finding none.
 *   • **No re-export shims anywhere.** Every importer comes to this door. A re-export
 *     is a second site that LOOKS like a definition site, which is how a home rots into
 *     a mirror.
 *   • **The prose that explains THE NUMBER lives here; the prose that explains THE
 *     MECHANISM stays with the code.** Where one paragraph did both it was split at
 *     that seam, and the module left behind carries a one-line pointer back here.
 *   • **Values that reference each other in prose stay adjacent** (see §7, whose five
 *     entries say "the guard below" about one another).
 *   • **Turning a knob here cannot be allowed to break a relation.** Every "these two
 *     numbers must agree" pair in the repository is written down exactly once, in
 *     `tuning.invariants.test.ts`, and nowhere else. If you change a value below and
 *     that test fails, the test is telling you the truth.
 *   • **Nothing here enforces a RANGE.** A value set to something absurd but
 *     self-consistent will pass everything and be found by a human. That is the price
 *     of a knob being easy to turn.
 *   • **Size limit, stated now so the split is not improvised later.** If this file
 *     passes ~1000 lines it splits into `lib/tuning/`, keeping the SAME section names
 *     as filenames, with a barrel that becomes the only import path and the leaves
 *     private. That is the one sanctioned barrel in the project.
 *
 * WHAT IS DELIBERATELY NOT HERE (DD-38's closed list): anything in a `world: 'MAIN'`
 * entrypoint; every z-index; DOM selectors, event/channel names, storage keys, table
 * and RPC names, and the four `*_SCHEMA_VERSION` constants; routine scoped CSS; the
 * derived/protocol-adjacent sizes (`MAX_DRAIN_BODY_BYTES`, `ANALYTICS_MAX_BATCH`, the
 * translation-retry backoff trio); `ACTION_BADGE_OFF_COLOR`; user-visible strings; the
 * YouTube adapter's `opacity < 0.1` read; and the already-centralised homes
 * (`packages/shared/**`, `lib/config.ts`, `lib/theme/theme-tokens.css`,
 * `backend/src/config/env.ts`). The backend keeps its three tunables where they are.
 */

// ─────────────────────────────────────────────────────────────────────────────
// §1  The selection highlight on the strip
//
// The blue plaque drawn over a phrase the user has dragged across in the subtitle
// strip. One merged plaque per visual row, softly padded and rounded — as light as the
// strip's warm-sand current-word pill, but blue. Drawn as a TRANSLUCENT wash ON TOP of
// the text (not behind it): the current line sits on a near-opaque black plate, so a
// plaque behind the reel would be hidden there — an on-top translucent plaque stays
// visible on every line while the text still reads through it.
//
// Rendered by `lib/capture/use-selection-overlay.ts`, which exists because the
// browser's own `::selection` is square and hard-blue and only its COLOUR is stylable
// — a rounded, padded highlight has to be drawn by us.
// ─────────────────────────────────────────────────────────────────────────────

/** The wash itself. Translucent on purpose — the text must read through it. */
export const HIGHLIGHT_BG: string = 'rgba(126, 178, 255, 0.4)'

/** Corner rounding of the plaque, in px. */
export const HIGHLIGHT_RADIUS_PX: number = 6

/** Horizontal breathing room around the selected text, per side, in px. */
export const HIGHLIGHT_PAD_X_PX: number = 4

/** Vertical breathing room, per side, in px. Kept tight so adjacent rows don't merge. */
export const HIGHLIGHT_PAD_Y_PX: number = 1

// ─────────────────────────────────────────────────────────────────────────────
// §2  The subtitle strip
//
// The rolling subtitle band that lives inside YouTube's own caption layer: when its
// loading shimmer is allowed to appear, how big its text is at a given player width,
// how far it insets in fullscreen, and where the plugin's control pill sits when the
// player gets narrow.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How long a video must have been waiting before the DW-71 skeleton may appear at all.
 *
 * The skeleton was built for the wait that takes seconds. In real use the transcript
 * usually arrives in two or three hundred milliseconds, so without a floor the shimmer
 * appears and vanishes on EVERY video opened: the eye catches the movement, nothing
 * informative happened, and it reads as a glitch rather than as progress. A flash of a
 * loading state is worse than showing nothing, and the standard remedy is to make the
 * indicator earn its appearance.
 *
 * 400 ms (Lev, 2026-07-29) sits above the common case and far below the waits worth
 * drawing — a transcript that lands under it is never announced, the strip simply
 * appears. Note which way this cuts: it can only ever REMOVE a skeleton, never add one,
 * so every suppression term in `showSkeleton` still decides on its own.
 */
export const SKELETON_DELAY_MS: number = 400

/**
 * Below this player width YouTube's control row gets cramped, so the redesign floats
 * the plugin controls to the player's top-left corner instead of the right cluster
 * (minimal-design-mockup-responsive.html `.pluginFloat`). Read from the player rect.
 */
export const CONTROL_BAR_NARROW_MAX_PX: number = 520

/** Floor: a small / narrow player never takes the strip's current line below this. */
export const STRIP_FONT_MIN_PX: number = 14

/**
 * Ceiling set to the standard (default, non-theater) 854px player's size
 * (854 × 0.022 ≈ 18.8) so WIDE (theater) and FULLSCREEN don't blow the subtitles up —
 * they render at the same size as the normal player instead of growing to fill the
 * extra width. Narrow players still scale down toward the floor.
 */
export const STRIP_FONT_MAX_PX: number = 19

/** Current-line px per px of player width, between the floor and the ceiling above. */
export const STRIP_FONT_WIDTH_RATIO: number = 0.022

/**
 * FULLSCREEN horizontal inset, per side, as a percentage of the player width.
 *
 * In fullscreen the player is edge-to-edge, so a full-width strip runs its RIGHT edge
 * under YouTube's fullscreen side controls (like / dislike / comment / share column).
 * We inset the strip symmetrically per side so it stays centred and NARROWER —
 * occupying the middle (100 − 2×inset)% of the width — clearing those controls without
 * hiding the strip. 20% per side leaves the middle 60%. Windowed is 0 (full width).
 */
export const STRIP_FS_SIDE_INSET_PCT: number = 20

// ─────────────────────────────────────────────────────────────────────────────
// §3  Replay, loop and head-start
//
// What happens when the user presses "play again" or "loop": how far BEFORE the phrase
// we start (so the first syllable is not clipped), how the pass is guarded at its end,
// and how long the review card waits for its embedded player.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Head-start subtracted from a phrase's PRECISE spoken start (the main-world json3
 * sniffer's per-word times) so playback opens a hair before the first syllable rather
 * than on top of it. Small, because the timing it corrects is already accurate.
 */
export const PRECISE_HEAD_START_SEC: number = 0.3

/**
 * Head-start used when the timing source has NO answer (transcript not yet loaded, word
 * not indexed): currentTime − this lands roughly near the phrase. Larger than the
 * precise one because it is compensating for a guess, not for latency. The rolling
 * strip's own last-resort replay time uses this SAME value rather than a second
 * hardcoded 0.75.
 */
export const FALLBACK_HEAD_START_SEC: number = 0.75

/**
 * Loop span (seconds) used when there is no usable transcript, or the phrase falls in
 * the last cue, so there is no next-cue boundary to end on. Keeps Loop working on
 * captionless videos.
 */
export const LOOP_DEFAULT_SPAN_SEC: number = 6

/**
 * A replay pauses this far BEFORE the segment's end, so the clock stays inside the
 * segment's line: the strip keeps that line current with its last word highlighted,
 * instead of flipping to the next line (a segment's end IS the next cue's start).
 */
export const REPLAY_END_GUARD_SEC: number = 0.06

/**
 * A segment must play at least this long before the guarded pause point — otherwise a
 * very short selection (a word whose next word starts less than the end guard later)
 * would pause on frame 1 and play nothing. This is the reason a one-word selection
 * plays at all, so it has to stay above REPLAY_END_GUARD_SEC.
 */
export const REPLAY_MIN_PLAY_SEC: number = 0.15

/**
 * Wall-clock ceiling on ONE play pass, beyond its expected length: if the clock never
 * reaches the pause point within this window the video ended, stalled, or the user
 * paused it — release ownership so it can't strand `active` (and thus the
 * hover-to-pause suppression) true forever.
 */
export const REPLAY_SAFETY_SLACK_MS: number = 1500

/**
 * How long the review card waits for the relay AND the player to report ready before
 * giving up and rendering text only (AC-18). Generous enough for a cold embed on a slow
 * line, short enough that a dead relay does not hold the learner up.
 */
export const PLAYER_READY_TIMEOUT_MS: number = 6000

// ─────────────────────────────────────────────────────────────────────────────
// §4  How the transcript is cut into lines
//
// YouTube hands us time-windowed caption events; we re-segment them into lines that
// fall on natural speech boundaries, because those are the chunks worth shadowing.
// A line ends at a speech PAUSE or at sentence/clause PUNCTUATION — but only once it is
// long enough, and it is force-broken once it gets too long.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Never break BELOW this many words, so a stray "Yes." or a tiny pause is merged
 * forward into a line long enough to be a useful shadowing chunk.
 */
export const MIN_CUE_WORDS: number = 4

/**
 * Always break AT this many words, so a fast run with no pause or punctuation in sight
 * can't grow without bound.
 */
export const MAX_CUE_WORDS: number = 12

/**
 * A start-to-start gap at least this long between two consecutive words is treated as a
 * speech PAUSE — a natural phrase boundary and the primary break signal for the
 * punctuation-LESS auto-captions (ASR), which YouTube emits as lowercase words with no
 * periods/commas. (Manual captions add punctuation, which breaks first; ASR relies on
 * this.) Between-words spacing in fluent speech is ~200–400 ms, so 700 ms cleanly marks
 * a real pause. Tune to taste — lower = shorter, more frequent lines.
 */
export const PAUSE_GAP_MS: number = 700

/**
 * Nominal spoken length (ms) of a word when the selection ends at the very last
 * transcript word, so there is no "next word start" to bound it.
 */
export const DEFAULT_LAST_WORD_MS: number = 600

// ─────────────────────────────────────────────────────────────────────────────
// §5  How much transcript we hold
//
// Story 7.2 (history-buffer cap / ≤50 MB NFR): a defensive upper bound on how much
// transcript we keep in memory for ONE video. A normal video is far under these — a
// 1-hour ASR track is ~8-10k words / ~800 cues (a few hundred KB), so the FULL
// transcript and the full scroll-back are kept untouched. The caps only trim a
// pathological multi-hour single transcript, keeping the FIRST N (the start, where
// playback begins), so memory stays bounded (~a few MB at the cap) regardless of
// length. The live strip's DOM cost is bounded separately by the deferred strip
// virtualization (considerations.md) — these caps bound the DATA.
// ─────────────────────────────────────────────────────────────────────────────

/** Ceiling on retained cues (lines) for one video. */
export const MAX_TRANSCRIPT_CUES: number = 5000

/**
 * Ceiling on retained words for one video. Deliberately >> MAX_TRANSCRIPT_CUES (~8×) so
 * the `perWord` discriminator can never be flipped by the caps themselves.
 */
export const MAX_TRANSCRIPT_WORDS: number = 40000

/**
 * The bar for calling a track "per-word": the fraction of words that must carry a
 * DISTINCT spoken start time.
 *
 * True per-word times only exist for ASR — each word carries its OWN start. Manual /
 * whole-sentence captions put a phrase in ONE json3 seg at ONE tStartMs (no per-word
 * tOffsetMs), so a whole run of words shares a single start time. Real ASR sits at
 * ~1.0 distinct starts per word; any block/manual track is well below.
 *
 * 0.8 and not 0.5: a manual track with 2 words per seg would sit at exactly 0.5, so 0.5
 * misread it as per-word and drew a karaoke pill on a shared time. Below the bar the
 * track is line-level and the strip draws the block plainly with NO karaoke pill.
 */
export const PER_WORD_TIMING_RATIO: number = 0.8

// ─────────────────────────────────────────────────────────────────────────────
// §6  Waiting for YouTube to settle
//
// DD-20 — the extension waits for YouTube's own UI to be present before it paints its
// surfaces, so nothing flashes in early and then jumps or vanishes. These are the
// timings of that wait, plus the two graces that decide when a NOTICE about a missing
// transcript or a missing player is finally allowed to be honest.
//
// The ordering matters and is enforced by the invariant test: SETTLE_TIMEOUT_MS must
// stay ABOVE both 4 s graces below.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The settle signal is polled (not observed) — bounded by the timeout, trivially
 * testable with fake timers, and 100 ms is imperceptible against first paint.
 */
export const SETTLE_POLL_MS: number = 100

/**
 * Hard backstop: the extension must ALWAYS appear, even on an unrecognized YouTube
 * layout where no marker ever shows (T-60). Above NO_SUBS_SETTLE_MS (4 s) to give a
 * slow connection room, small enough that a user never reads it as broken.
 */
export const SETTLE_TIMEOUT_MS: number = 5000

/**
 * How long after mount the "No subtitles here" notice is held back. It surfaces ONLY if
 * we still have no transcript after this grace, so a captioned video that is merely
 * still fetching its timedtext never flashes the notice.
 */
export const NO_SUBS_SETTLE_MS: number = 4000

/**
 * Story 10.1 (DD-20): the same 4 s settle-grace concept as NO_SUBS_SETTLE_MS, for the
 * "Subtitles not detected." degraded notice. It must not flash from a one-shot check at
 * mount before the player has hydrated, and must never STICK once a player appears — so
 * the notice only surfaces if the player is STILL absent after this grace.
 */
export const DEGRADED_SETTLE_MS: number = 4000

/**
 * Story 8.2: how often the ad-aware opener re-checks whether the real target video is
 * on screen (ad finished, player rendered) before opening a pending deck replica.
 */
export const PENDING_REPLAY_POLL_MS: number = 400

/**
 * How many times a pending card's replay retries while it waits for the per-word timing
 * to arrive — enough for the destination transcript to land.
 *
 * This is a COUNT, not a duration: the retry interval it multiplies is a bare 500 ms
 * still sitting in `entrypoints/content/App.vue`'s `replayPendingCard`, which the agreed
 * move did not cover. At that interval 16 attempts is about 8 seconds. Turning this knob
 * alone therefore changes the budget, and turning the 500 there changes it too — worth
 * knowing before you turn either.
 */
export const MAX_REPLAY_ATTEMPTS: number = 16

// ─────────────────────────────────────────────────────────────────────────────
// §7  Landing on the saved moment
//
// DD-23 — arriving AT the saved moment, not near it. The in-page deck jump lands on the
// destination instantly, but YouTube starts every video at 0, so without this the user
// watches a second or more of an opening they never asked for and is then yanked
// forward. We seek at the EARLIEST instant a seek can stick.
//
// First the grace that decides WHEN a navigation is a navigation; then the five LAND_*
// values, which are ONE BLOCK whose reasons refer to each other — the long ceiling is
// only safe because of the start window, and the start window is only tolerable because
// the poll is tight. Read those five together; do not turn one alone.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How long the URL-poll watchdog waits for YouTube's native navigation event before
 * routing the navigation itself.
 *
 * Measured live on youtube.com (2026-07-24): YouTube changes the URL 0.3–1.1 s BEFORE
 * it fires `yt-navigate-finish`, so the poll routinely notices a navigation first. The
 * grace must outlast that gap, or a healthy navigation would route twice — once early
 * through the watchdog and again on the real event. 2 s is roughly twice the observed
 * worst case while bounding degraded-mode latency at poll (≤1 s) + grace ≈ 3 s.
 *
 * Getting this too SHORT degrades to the older behavior (an extra teardown+remount that
 * the mount counter absorbs), not to a broken one — the failure is graceful by design.
 */
export const NATIVE_NAV_GRACE_MS: number = 2000

/**
 * Tight: this races the first frames of playback, and every poll interval it misses is
 * opening footage the user sees.
 */
export const LAND_POLL_MS: number = 50

/**
 * Ceiling. Deliberately far longer than feels natural for a timer, because the thing it
 * waits out is an ad break: live testing hit a 193-second unskippable pre-roll, and any
 * ceiling shorter than the ad just hands the job back to the late DD-17 path this story
 * exists to pre-empt. Waiting this long is safe ONLY because of the start-window guard
 * below — we place the position only while the destination is still at its beginning,
 * so a late tick can never yank a user who is already watching.
 */
export const LAND_TIMEOUT_MS: number = 300000

/**
 * We only place the position while the destination is still at its beginning. Past this
 * the video is being watched — by the user, or already placed by the DD-17 opener — and
 * yanking it would be worse than doing nothing.
 */
export const LAND_START_WINDOW_S: number = 5

/**
 * A target closer than this to the end is not landed on: seeking there runs the video
 * out and lets autoplay carry the user to a different video (observed live during 11.3).
 */
export const LAND_END_MARGIN_S: number = 2

/**
 * How long the moment is held for the card to claim. Comfortably longer than the card
 * takes to appear (navigation event → app remount → storage read), short enough that a
 * user whose card never opens is not left staring at a frozen frame.
 */
export const LAND_HOLD_FOR_CARD_MS: number = 4000

// ─────────────────────────────────────────────────────────────────────────────
// §8  Notices and flashes
//
// How long a transient confirmation or a transient complaint stays on screen. Each of
// these is ONE visual beat shown in more than one place at once, which is exactly why
// it is defined once here: the beat has to look like one event, not two that nearly
// agree.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The "card saved" beat. The green "Saved!" player banner self-dismisses after this,
 * and the control-bar Cards button flashes blue for exactly the same span — one
 * confirmation happening in two places, so the two must not drift apart.
 */
export const CARDS_SAVED_FLASH_MS: number = 2000

/**
 * The transient one-liner beat: the store's flash notice, the capture popup's save
 * FAILURE toast, and its replay-failure toast all dwell for this long. Long enough to
 * read a short sentence, short enough that it never has to be dismissed.
 */
export const FLASH_NOTICE_MS: number = 3000

// ─────────────────────────────────────────────────────────────────────────────
// §9  Polls, sessions and short-lived records
//
// Background rhythms the user never sees directly but definitely feels: how long an
// analytics session stays open, how eagerly we re-pull the profile after an upgrade,
// how long a deferred replay keeps trying, and how often the review badge re-counts.
// ─────────────────────────────────────────────────────────────────────────────

/** 30 minutes — the rolling idle window analytics tools use for the same purpose. */
export const ANALYTICS_SESSION_IDLE_MS: number = 30 * 60 * 1000

/**
 * A tab returning to the foreground can fire BOTH `visibilitychange('visible')` and
 * window `focus` in quick succession; coalesce them within this window so a single
 * return triggers a single onForeground call (one GET /profile, not two).
 */
export const PROFILE_REFRESH_COALESCE_MS: number = 1000

/**
 * How often the post-upgrade activation poll re-pulls the profile while it waits for
 * the webhook to write `subscription_status=active`.
 */
export const UPGRADE_POLL_INTERVAL_MS: number = 3000

/**
 * The whole budget for that poll. When it runs out we give up quietly — the foreground
 * re-pull still covers a very late webhook, and the user can reopen the panel.
 */
export const UPGRADE_POLL_TIMEOUT_MS: number = 60000

/**
 * How often "now" is re-stamped for the review due calculation. A frozen "now" would
 * leave a card saved after mount — or one whose interval elapsed while the panel sat
 * open — permanently absent from the badge. Slow on purpose: the badge is ambient, not
 * a clock.
 */
export const REVIEW_TICK_MS: number = 30_000

/**
 * Generous window for the in-memory cross-video replay latch: it only has to outlast a
 * fresh page's hydration churn plus any pre-roll ad break (which can be a couple of
 * unskippable spots). The latch is naturally scoped to this document and this video and
 * is cleared on dismiss, so a long TTL costs nothing.
 */
export const REPLAY_LATCH_TTL_MS: number = 5 * 60 * 1000

/**
 * TTL of the reload-surviving pending-card-replay record. Long enough for a slow reload
 * (pre-roll ad, cold cache); short enough that an abandoned navigation can never pop a
 * card days later (AC-77 resilience).
 */
export const PENDING_CARD_REPLAY_TTL_MS: number = 2 * 60 * 1000

/**
 * How long the worker-start activation path waits before acting, so that `onInstalled` —
 * which arrives within one or two milliseconds of the worker's module being evaluated,
 * measured — gets to name the reason when there is one.
 *
 * WITHOUT THIS DELAY THE FEATURE STILL WORKS AND THE RECORD LIES. The worker-start call
 * is made synchronously while the entrypoint's body runs, so it would always reach the
 * claim first and every install and every update would be filed as
 * `first-worker-start-since-enable` — burying the very distinction the record was added
 * to make. The delay costs nothing where it applies: on install and update `onInstalled`
 * acts immediately and this timer finds the work done, and in the two cases where no
 * event ever comes (disable → enable, restart) a quarter of a second is invisible
 * against a page the user has not looked at yet — and far inside the ~5 s that restored
 * tabs take to finish loading.
 *
 * If the event were ever slower than this, the outcome is a MISLABELLED record, never a
 * missed or doubled activation: `activate-once`'s module-scope guard still allows
 * exactly one run per worker.
 */
export const ACTIVATION_TRIGGER_GRACE_MS: number = 250

// ─────────────────────────────────────────────────────────────────────────────
// §10  Content thresholds
//
// Where a piece of text stops being short. Per-card layout in the deck is derived
// purely from content: long text switches the card to a 2-line clamp plus a dedicated
// video-title meta line; short text stays a compact one-liner.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Characters of phrase (or of translation) past which a deck card switches to the
 * "lots of text" layout.
 */
export const CARD_LONG_PHRASE_CHARS: number = 40

/**
 * Characters of VIDEO TITLE past which a deck card switches to the same layout — a
 * dedicated video-title line that wraps, so the title is never cut mid-word with an
 * ellipsis.
 */
export const CARD_LONG_TITLE_CHARS: number = 28
