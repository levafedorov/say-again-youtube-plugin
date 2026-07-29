// What the caption layer draws right now: the real rolling-subtitle strip, the
// DW-71 shimmering skeleton that stands in for it, or nothing at all.
//
// This module exists so the two decisions CANNOT DRIFT APART. Before DW-71 there was
// one `active` computed inside RollingSubtitles.vue; adding a second surface to the
// same host meant restating its suppression terms somewhere else, and a restated list
// is a list that goes stale — the day someone adds a term to one copy, the skeleton
// starts painting over an ad while the strip correctly yields. So the shared terms are
// named once here (`canDrawInCaptionLayer`) and BOTH surfaces are derived from it.
//
// Pure on purpose: RollingSubtitles.vue reads these inputs from the adapter every rAF,
// and a .vue file cannot be unit-tested in this package (vitest runs in `node`, no DOM).
// Keeping the decision here is what makes "the skeleton must never show during an ad"
// an assertion instead of a hope — see strip-visibility.test.ts.

/**
 * The suppression inputs, all read from the VideoPlayerAdapter once per frame. Every
 * one of them is a reason to hand the caption line back to YouTube.
 */
export interface CaptionLayerFloor {
  /** A visible player exists to anchor to. Nothing to draw on without it. */
  hasPlayer: boolean
  /**
   * YouTube is hiding/moving its OWN caption line right now (fullscreen: the
   * "scroll up for recommendations" panel is up). We mirror its intent so we never
   * cover the panel it just made room for.
   */
  nativeSuppressed: boolean
  /**
   * A YouTube ad is on screen. Its <video> and its timedtext are the AD's, not the
   * content we captured — drawing over it would caption the wrong thing.
   */
  adPlaying: boolean
  /** The player is pinned to the corner mini-player; a full-width strip has no place there. */
  miniplayer: boolean
  /**
   * A live stream, whose transcript is incremental or absent — a static-cue strip
   * would be stale or wrong, so keep native captions instead.
   */
  live: boolean
  /**
   * The user's caption intent, read from the native CC toggle. We hide the native line
   * and draw our own, so ignoring this would mean the "turn subtitles off" button
   * cannot actually turn subtitles off.
   */
  captionsOn: boolean
}

/**
 * The floor shared by the real strip and its skeleton: may we paint in the player's
 * caption layer AT ALL right now? Neither surface may ever pass this gate on its own.
 */
export function canDrawInCaptionLayer(floor: CaptionLayerFloor): boolean {
  return (
    floor.hasPlayer &&
    !floor.nativeSuppressed &&
    !floor.adPlaying &&
    !floor.miniplayer &&
    !floor.live &&
    floor.captionsOn
  )
}

/**
 * Draw the REAL strip (and hide the native caption line) — the Option-A floor,
 * "never worse than today".
 *
 * `transcriptReady` carries the whole data half of that floor: the store holds
 * words AND they belong to the video on screen NOW. The instant it is false — json3
 * missed or cache-served, an XML body that parsed empty, a video with no captions, the
 * gap right after an SPA navigation, or the dev force-miss switch — we render nothing
 * and native captions stay visible. A blank or frozen strip, or the PREVIOUS video's
 * text, is structurally impossible.
 */
export function showStrip(floor: CaptionLayerFloor, transcriptReady: boolean): boolean {
  return transcriptReady && canDrawInCaptionLayer(floor)
}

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
 * so every suppression term above still decides on its own.
 */
export const SKELETON_DELAY_MS = 400

/**
 * Draw the DW-71 placeholder skeleton in the strip's place.
 *
 * The point of the whole change: when the transcript has not arrived we used to tell
 * the viewer *"No subtitles here — turn on subtitles to save phrases"*, which is a lie
 * on any video that has captions and simply did not hand us a body (DW-70: YouTube
 * answering /api/timedtext with 200 OK and zero bytes). A shimmer says "still coming"
 * without blaming the reader.
 *
 * `stillTrying` is the honesty term and it is deliberately NOT `!transcriptReady`:
 * it goes false only once the server has POSITIVELY said this video carries no caption
 * tracks, or the auto-enable attempts have run out (see the transcript store). A video
 * we KNOW to be captionless never shimmers — it gets the plain notice, which is the one
 * case where that sentence is true. And an endless shimmer would be its own lie, so
 * once the attempts are exhausted this goes false and the notice takes over.
 *
 * Note what that leaves: while we do not yet KNOW, we shimmer. The two costs are not
 * symmetric — a needless few seconds of shimmer on a captionless video ends in the
 * honest notice anyway, whereas a needless "No subtitles here" on a captioned one is
 * the exact lie this change exists to remove.
 *
 * `waitedMs` is how long this video has been waiting (now minus the transcript store's
 * `waitStartedAtMs`, which restarts per video). Below SKELETON_DELAY_MS nothing is
 * drawn — see that constant for why a flash is worse than silence. It defaults to
 * "waited forever" so a caller that is not talking about time at all still gets the
 * pure decision; the one caller that renders (RollingSubtitles) always passes it.
 */
export function showSkeleton(
  floor: CaptionLayerFloor,
  transcriptReady: boolean,
  stillTrying: boolean,
  waitedMs = Number.POSITIVE_INFINITY,
): boolean {
  return (
    !transcriptReady &&
    stillTrying &&
    waitedMs >= SKELETON_DELAY_MS &&
    canDrawInCaptionLayer(floor)
  )
}
