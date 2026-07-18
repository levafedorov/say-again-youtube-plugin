import { onMounted, onUnmounted, watch } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'

// Hover-to-pause (Story 1.6), structured like use-subtitle-capture: document
// listeners wired in onMounted, torn down in onUnmounted, reaching the caption
// area only through adapter.isWithinSubtitle. Platform-agnostic — only the
// adapter knows YouTube's markup.
//
// `enabled` is a getter (not a plain boolean) so the composable reads the CURRENT
// setting at event time — that is what makes a toggle take effect immediately
// without a re-mount (AC 5).
//
// `interactionOpen` (Story 2.6): a second "keep paused" source — any SayAgain
// text-input overlay (first-run prompt or settings picker) is open. Default
// `() => false` keeps the signature backward-compatible for existing callers.
//
// The reconcile model replaces the scattered pause/resume in the pointer handlers
// and the enabled-watcher with a single predicate driven by three inputs (pointer
// state, enabled setting, overlay state). See Dev Notes → "The reconcile model".
// `extraInside` (rolling-subtitles Step A): a THIRD "keep paused" source, driven
// by hover over OUR rolling strip. The strip replaces (and hides) YouTube's native
// caption line, so `adapter.isWithinSubtitle` — which only knows YouTube's markup —
// never fires for it. The strip lives in our shadow overlay and reports its own
// hover state; App.vue feeds it in here so hovering the strip pauses the video
// exactly like hovering the native line used to (letting the line hold still to
// select a phrase). Default `() => false` keeps the signature backward-compatible.
// `forcePause` (redesign): a "keep paused" source that IGNORES the hover-to-pause
// setting entirely — holds the video paused whenever it's true regardless of `enabled`.
// Used for modal capture surfaces (the capture popup and the first-run language window):
// when one is open the frame must hold so the user can read/decide, whether or not
// hover-to-pause is on. Play again / Loop still play, because they don't re-trigger a
// reconcile (once we've paused, reconcile won't re-pause while pausedByHover is set).
// `playbackActive` (redesign): a loop or a replay is running, so playback is OWNED by
// that feature — hovering the subs must NOT pause it (active functionality has priority
// over hover-to-pause). While it's true we hold nothing; the loop/replay drives the
// player itself, and its own end state (replay → paused, loop-off → resumed) stands.
export function useHoverToPause(
  adapter: VideoPlayerAdapter,
  enabled: () => boolean,
  interactionOpen: () => boolean = () => false,
  extraInside: () => boolean = () => false,
  forcePause: () => boolean = () => false,
  playbackActive: () => boolean = () => false,
): void {
  let insideSubtitle = false
  let pausedByHover = false

  // The video must be held paused while `forcePause` is true (a modal capture surface is
  // open — regardless of the setting), OR hover is ON and EITHER the cursor is in the
  // subtitle area OR a SayAgain interaction overlay is open (Story 2.6) OR the cursor is
  // over our rolling strip / its capture popup (Step A). BUT an active loop/replay wins
  // over all of that — it owns playback, so we hold nothing while it runs.
  function shouldHoldPaused() {
    if (playbackActive()) return false
    return forcePause() || (enabled() && (insideSubtitle || interactionOpen() || extraInside()))
  }

  // Debounce the RESUME (redesign fix for the hover-flicker): moving the cursor from one
  // subtitle line to the next crosses a tiny non-hover gap for a frame, which would
  // resume-then-re-pause the video (a visible blip). We hold the pause for a short beat
  // before resuming; if the hover condition becomes true again in that window (the
  // cursor landed on the next line) the resume is cancelled and the video never blips.
  const RESUME_DELAY_MS = 140
  let resumeTimer: ReturnType<typeof setTimeout> | null = null
  function cancelResume() {
    if (resumeTimer) {
      clearTimeout(resumeTimer)
      resumeTimer = null
    }
  }

  // Single point that brings the player in line with shouldHoldPaused(), keeping
  // the AC-6 guard: only resume what WE paused (pausedByHover), never the user's pause.
  function reconcile() {
    if (shouldHoldPaused()) {
      cancelResume()
      if (!pausedByHover && !adapter.isPaused()) {
        if (adapter.pause()) pausedByHover = true
      }
    } else if (playbackActive()) {
      // A loop/replay now OWNS the player — drop our hover-pause claim IMMEDIATELY and
      // WITHOUT resuming: the loop/replay drives play/pause itself, and its end state
      // (replay → paused) must stand. Clearing the flag now (rather than via the delayed
      // resume below) means a replay that finishes inside the debounce window can't leave a
      // stale pausedByHover that later resumes the video on its own.
      cancelResume()
      pausedByHover = false
    } else if (pausedByHover && !resumeTimer) {
      resumeTimer = setTimeout(() => {
        resumeTimer = null
        // Re-check at fire time: only resume if we still shouldn't hold (the cursor
        // didn't return to a line) and we're still the ones who paused.
        if (!shouldHoldPaused() && pausedByHover) {
          adapter.play()
          pausedByHover = false
        }
      }, RESUME_DELAY_MS)
    }
  }

  // Enter the subtitle area: update flag, then reconcile.
  // Synchronous pause in the handler — no timer/debounce — so it lands in
  // single-digit ms, well inside the 300 ms budget by construction (NFR2, AC 3).
  function handleMouseOver(e: MouseEvent) {
    if (!adapter.isWithinSubtitle(e.target as Node | null) || insideSubtitle) return
    insideSubtitle = true
    reconcile()
  }

  // Leave the subtitle area: the standard delegation check — the pointer left the
  // subtitle subtree (relatedTarget is outside), not just moved between child
  // segments. Update flag, then reconcile. adapter.play() resumes from the
  // current position (the video was paused in place).
  function handleMouseOut(e: MouseEvent) {
    if (!insideSubtitle) return
    if (!adapter.isWithinSubtitle(e.target as Node | null)) return
    if (adapter.isWithinSubtitle(e.relatedTarget as Node | null)) return
    insideSubtitle = false
    reconcile()
  }

  // Reconcile on any change to enabled or interactionOpen — covers:
  //   ON→OFF while hover-paused (existing AC 5),
  //   overlay open while playing (Story 2.6 AC 2),
  //   overlay close while cursor off subtitle (Story 2.6 AC 3).
  const stopWatch = watch([enabled, interactionOpen, extraInside, forcePause, playbackActive], reconcile)

  onMounted(() => {
    document.addEventListener('mouseover', handleMouseOver)
    document.addEventListener('mouseout', handleMouseOut)
  })

  onUnmounted(() => {
    document.removeEventListener('mouseover', handleMouseOver)
    document.removeEventListener('mouseout', handleMouseOut)
    cancelResume()
    stopWatch()
  })
}
