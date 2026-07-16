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
export function useHoverToPause(
  adapter: VideoPlayerAdapter,
  enabled: () => boolean,
  interactionOpen: () => boolean = () => false,
  extraInside: () => boolean = () => false,
): void {
  let insideSubtitle = false
  let pausedByHover = false

  // The video must be held hover-paused while hover is ON and EITHER the cursor
  // is in the subtitle area OR a SayAgain interaction overlay is open (Story 2.6)
  // OR the cursor is over our rolling strip / its capture popup (Step A).
  function shouldHoldPaused() {
    return enabled() && (insideSubtitle || interactionOpen() || extraInside())
  }

  // Single point that brings the player in line with shouldHoldPaused(), keeping
  // the AC-6 guard: only resume what WE paused (pausedByHover), never the user's pause.
  function reconcile() {
    if (shouldHoldPaused()) {
      if (!pausedByHover && !adapter.isPaused()) {
        if (adapter.pause()) pausedByHover = true
      }
    } else if (pausedByHover) {
      adapter.play()
      pausedByHover = false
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
  const stopWatch = watch([enabled, interactionOpen, extraInside], reconcile)

  onMounted(() => {
    document.addEventListener('mouseover', handleMouseOver)
    document.addEventListener('mouseout', handleMouseOut)
  })

  onUnmounted(() => {
    document.removeEventListener('mouseover', handleMouseOver)
    document.removeEventListener('mouseout', handleMouseOut)
    stopWatch()
  })
}
