import { onScopeDispose, ref, type Ref } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'

// A plain A→B loop over the player (T-53 — a repeat, no auto-calibration). Shared by
// the capture popup's Loop button (a captured fragment, App.vue) and the rolling
// strip's control-bar pill (the whole current line, RollingSubtitles) so the loop
// mechanism lives in exactly one place. `seekTo()` also resumes playback; a light rAF
// re-seeks to the start the moment the clock passes the end. Auto-stops on scope
// dispose (component unmount) so the rAF never leaks.
export function useLoop(adapter: Pick<VideoPlayerAdapter, 'getCurrentTime' | 'seekTo'>): {
  looping: Ref<boolean>
  start: (startSec: number, endSec: number) => void
  stop: () => void
  toggle: (startSec: number, endSec: number) => void
} {
  const looping = ref(false)
  let raf = 0
  let startSec = 0
  let endSec = 0

  function tick() {
    if (!looping.value) return
    if (adapter.getCurrentTime() >= endSec) adapter.seekTo(startSec)
    raf = requestAnimationFrame(tick)
  }

  function stop() {
    looping.value = false
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  function start(s: number, e: number) {
    startSec = s
    endSec = e
    looping.value = true
    adapter.seekTo(startSec) // seekTo also plays
    raf = requestAnimationFrame(tick)
  }

  function toggle(s: number, e: number) {
    if (looping.value) stop()
    else start(s, e)
  }

  onScopeDispose(stop)

  return { looping, start, stop, toggle }
}
