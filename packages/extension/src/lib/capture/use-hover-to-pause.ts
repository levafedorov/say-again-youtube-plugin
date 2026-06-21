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
// Design choice (Task 4): the one immediate-effect case the pointer events don't
// cover — flipping OFF while currently hover-paused and still inside the area — is
// handled here with an internal `watch(enabled)`, keeping App.vue free of this
// concern. Everything else needs no watcher because enabled() is re-read on every
// pointer event.
export function useHoverToPause(
  adapter: VideoPlayerAdapter,
  enabled: () => boolean,
): void {
  let insideSubtitle = false
  let pausedByHover = false

  // Enter the subtitle area: pause only if hover is ON and the video is actually
  // playing (never resume a video the user paused themselves). Capturing the
  // pausedByHover flag here is the AC 4 resume guard.
  function handleMouseOver(e: MouseEvent) {
    if (!adapter.isWithinSubtitle(e.target as Node | null) || insideSubtitle) return
    insideSubtitle = true
    if (enabled() && !adapter.isPaused()) {
      // Synchronous pause in the handler — no timer/debounce — so it lands in
      // single-digit ms, well inside the 300 ms budget by construction (NFR2, AC 3).
      if (adapter.pause()) pausedByHover = true
    }
  }

  // Leave the subtitle area: the standard delegation check — the pointer left the
  // subtitle subtree (relatedTarget is outside), not just moved between child
  // segments. Resume only what hover paused (AC 4). adapter.play() resumes from
  // the current position (the video was paused in place), so it lands "from
  // exactly the paused position".
  function handleMouseOut(e: MouseEvent) {
    if (!insideSubtitle) return
    if (!adapter.isWithinSubtitle(e.target as Node | null)) return
    if (adapter.isWithinSubtitle(e.relatedTarget as Node | null)) return
    insideSubtitle = false
    if (pausedByHover) {
      adapter.play()
      pausedByHover = false
    }
  }

  // ON→OFF while currently hover-paused and still inside the area: the pointer
  // events won't fire until the cursor moves, so resume immediately here (AC 5).
  const stopWatch = watch(enabled, (isEnabled) => {
    if (!isEnabled && pausedByHover) {
      adapter.play()
      pausedByHover = false
    }
  })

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
