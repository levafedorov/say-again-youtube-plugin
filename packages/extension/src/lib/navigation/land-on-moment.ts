// DD-23 — arriving AT the saved moment, not near it.
//
// The in-page deck jump (Story 11.3) lands on the destination instantly, but YouTube
// starts every video at 0 and the DD-17 replay opener only places the position once the
// WHOLE page has settled (`document.readyState === 'complete'`, no ad, player present).
// Between those two the user watches a second or more of the opening they never asked
// for and is then yanked forward — reported by Lev: "видео начинает играть с самого
// начала а потом переносит меня на место сохранения".
//
// The fix is to seek at the EARLIEST instant a seek can stick — when the destination's
// media reports metadata — rather than waiting for the whole page.
//
// What this deliberately does NOT do is hold the video paused until then. That was
// tried, and it wedged the player: pausing repeatedly while YouTube was still loading
// the media left it at readyState 0 with no duration, never starting at all. YouTube
// owns play/pause during a navigation; we only place the position.
//
// Plain TS with injected probes and no DOM at import time — unit-testable with fake
// timers, the same shape as `createSettleGate` (DD-20) and `createNavigationTrigger`.

// Tight: this races the first frames of playback, and every poll interval it misses is
// opening footage the user sees.
export const LAND_POLL_MS = 50
// Ceiling. Deliberately far longer than feels natural for a timer, because the thing it
// waits out is an ad break: live testing hit a 193-second unskippable pre-roll, and any
// ceiling shorter than the ad just hands the job back to the late DD-17 path this story
// exists to pre-empt. Waiting this long is safe ONLY because of the start-window guard
// below — we place the position only while the destination is still at its beginning,
// so a late tick can never yank a user who is already watching.
export const LAND_TIMEOUT_MS = 300000
// We only place the position while the destination is still at its beginning. Past this
// the video is being watched — by the user, or already placed by the DD-17 opener — and
// yanking it would be worse than doing nothing.
export const START_WINDOW_S = 5
// A target closer than this to the end is not landed on: seeking there runs the video
// out and lets autoplay carry the user to a different video (observed live during 11.3).
export const END_MARGIN_S = 2
// How long the moment is held for the card to claim. Comfortably longer than the card
// takes to appear (navigation event → app remount → storage read), short enough that a
// user whose card never opens is not left staring at a frozen frame.
export const HOLD_FOR_CARD_MS = 4000

export interface LandOnMomentOptions {
  /** The moment to arrive at, in seconds. */
  target: number
  /** True while the destination video (not the one we left) is the current one. */
  isAtDestination: () => boolean
  /** True while an ad is on screen — its playback is YouTube's business, not ours. */
  isAdPlaying: () => boolean
  /**
   * The DESTINATION media's state, or null while the player still holds the media we
   * navigated away from or has none. `hasMetadata` is readyState >= HAVE_METADATA: the
   * first instant a seek sticks.
   */
  media: () => { hasMetadata: boolean; duration: number } | null
  /** Current playback position, in seconds. */
  getTime: () => number
  /** Place the position. */
  seek: (to: number) => void
  /**
   * Hold playback right after landing, so the moment is not played twice — once by us
   * arriving and again when the card replays it. Whoever opens the card starts playback.
   */
  hold: () => void
  /** True while playback is running. */
  isPlaying: () => boolean
  /** Start playback — the safety valve, used only if playback never started at all. */
  release: () => void
  pollMs?: number
  timeoutMs?: number
  holdMs?: number
}

// The landing armed in THIS document, or null when none is. It lives here, in the
// module that creates the interval, because that is what it is a fact about: a document
// can have at most one landing in flight, and the thing that retires it is usually not
// the thing that armed it.
//
// It used to be a private field on `YouTubePlayerAdapter`, and that was wrong in a way
// no test could see. A document holds THREE adapter instances — the content
// entrypoint's (readiness signal + CSS, never navigates), `App.vue`'s (the one that
// jumps, rebuilt on every video-to-video navigation) and `DashboardApp.vue`'s — so a
// per-instance handle could only ever retire a landing that same instance armed. The
// toolbar switch cancelled through the entrypoint's instance, whose handle is
// permanently null, so switching SayAgain off left the watcher polling and the video
// seeked itself to the saved moment minutes later, with the extension switched off. The
// pre-existing "a new jump retires the previous one" rule had the same hole, since
// `App.vue`'s instance is a different object either side of a navigation; only the
// `hasArrived` latch below happened to cover it.
let currentLanding: (() => void) | null = null

/**
 * Retire the landing currently armed in this document, if there is one.
 *
 * Called by the toolbar on/off gate when SayAgain is switched off (DD-31): the user has
 * told us to stop touching the page, and a watcher that then seeks the video and pauses
 * it would be the extension acting after it was switched off. Also called by
 * `navigateTo` on every deck jump, where the newer intent replaces the older one.
 *
 * A no-op when nothing is armed, and safe to call any number of times.
 */
export function cancelCurrentLanding(): void {
  currentLanding?.()
}

/**
 * Place the saved moment as soon as the destination's media can hold it.
 *
 * Arming retires whatever landing this document already had — one at a time, always the
 * newest. Returns a cancel function, which callers may keep but need not: the module
 * itself owns the current landing, and `cancelCurrentLanding()` reaches it from
 * anywhere. Cancelling after the landing has finished is a no-op.
 */
export function landOnMoment(opts: LandOnMomentOptions): () => void {
  cancelCurrentLanding()
  const { target, isAtDestination, isAdPlaying, media, getTime, seek, hold, isPlaying, release } =
    opts
  const pollMs = opts.pollMs ?? LAND_POLL_MS
  const timeoutMs = opts.timeoutMs ?? LAND_TIMEOUT_MS
  const holdMs = opts.holdMs ?? HOLD_FOR_CARD_MS

  let poll: ReturnType<typeof setInterval> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const stop = () => {
    if (poll !== null) clearInterval(poll)
    if (timer !== null) clearTimeout(timer)
    poll = null
    timer = null
  }

  // Whether the destination has EVER been the current video. Before the first arrival,
  // "not at the destination" only means the router has not swapped yet, so we keep
  // waiting. AFTER it, the same reading means something took the user somewhere else
  // while we were still waiting — a second deck jump, a click on a recommendation, the
  // back button. The ceiling is five minutes (it has to outlast a pre-roll ad), so
  // without this latch the watcher survives that detour and is still armed if the user
  // comes back to this video on their own later: it would then seek to the old saved
  // moment and pause, which nobody asked for. Once we have arrived and left, this
  // landing is dead for good (DD-23).
  let hasArrived = false

  const tick = () => {
    // Still on the video we came from — the router flips the URL before it swaps the
    // media, and seeking in that window scrubs the video the user just left.
    if (!isAtDestination()) {
      if (hasArrived) stop()
      return
    }
    hasArrived = true
    // An ad owns the screen: never scrub it. The real video starts afterwards and this
    // poll catches it then.
    if (isAdPlaying()) return

    const m = media()
    // No destination media yet (still the previous one, or none at all).
    if (!m || !m.hasMetadata || !(m.duration > 0)) return
    // Nothing sensible to land on — leave the video alone entirely.
    if (target >= m.duration - END_MARGIN_S) {
      stop()
      return
    }
    // The destination is no longer at its beginning: either the user has started
    // watching or the DD-17 opener got there first. Either way the position is now
    // someone else's, and moving it would be a yank.
    if (getTime() > START_WINDOW_S) {
      stop()
      return
    }

    stop()
    seek(target)
    // Hold the moment for the card. Without this the phrase plays twice: once because
    // we arrived on it and it kept running, and again a beat later when the card opens
    // and replays it — reported by Lev after the landing itself was working.
    hold()
    // Safety: whoever opens the card starts playback. If nothing does — the card was
    // dismissed, its record expired, the app failed to mount — hand playback back
    // rather than leave the user on a frozen frame.
    //
    // What the safety must NOT do is judge by whether the video happens to be playing
    // when the deadline arrives. The card's replay plays the phrase and then PAUSES at
    // its end by design, so a deadline landing in that pause reads as "nobody took the
    // hold" and restarts the video underneath the user — reported by Lev: "вконце
    // проигрывания фразы происходит пауза пару секунд и потом проигрывание идёт дальше".
    // So we latch the fact that playback ever started at all; a deliberate pause after
    // that is the card's business, not ours.
    let claimed = false
    poll = setInterval(() => {
      if (!isPlaying()) return
      claimed = true
      if (poll !== null) clearInterval(poll)
      poll = null
    }, pollMs)
    timer = setTimeout(() => {
      if (poll !== null) clearInterval(poll)
      poll = null
      timer = null
      if (!claimed) release()
    }, holdMs)
  }

  // What the outside world can call to end this landing. It wraps `stop` rather than
  // being it, because `stop` is also used INSIDE the success path to tear the arrival
  // poll down before the hold phase arms its own timers — deregistering there would
  // leave the hold's release timer unreachable, and a release that fires after the user
  // has switched SayAgain off is the same defect one step later: the extension starting
  // playback while it is off.
  const cancel = () => {
    if (currentLanding === cancel) currentLanding = null
    stop()
  }
  // Registered BEFORE the first tick, so a landing that succeeds immediately still has
  // its hold-and-release phase cancellable.
  currentLanding = cancel

  poll = setInterval(tick, pollMs)
  timer = setTimeout(stop, timeoutMs)
  // Try at once: when the destination is already seekable this lands on the first frame.
  tick()

  return cancel
}
