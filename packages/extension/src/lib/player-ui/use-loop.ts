import { onScopeDispose, ref, type Ref } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'

// A shadowing A→B loop over the player (T-53 — a repeat, no auto-calibration). Shared by
// the capture popup's Loop button (a captured fragment, App.vue) and the rolling strip's
// control-bar pill (the whole current line, RollingSubtitles) so the loop mechanism lives
// in exactly one place. A light rAF watches the clock; when it passes the end, the loop
// PAUSES for a silent gap the SAME length as the segment (so you can repeat/shadow it out
// loud), then seeks back to the start and plays again. Auto-stops on scope dispose
// (component unmount) so neither the rAF nor the gap timer leaks.
export function useLoop(
  adapter: Pick<VideoPlayerAdapter, 'getCurrentTime' | 'seekTo' | 'pause'>,
): {
  looping: Ref<boolean>
  start: (startSec: number, endSec: number) => void
  stop: () => void
  toggle: (startSec: number, endSec: number) => void
} {
  const looping = ref(false)
  let raf = 0
  let startSec = 0
  let endSec = 0
  // While `inGap` we're in the silent pause between repetitions — the rAF keeps running
  // but doesn't re-trigger the pause; the gap timer resumes playback.
  let inGap = false
  let gapTimer: ReturnType<typeof setTimeout> | null = null

  function clearGap() {
    if (gapTimer) {
      clearTimeout(gapTimer)
      gapTimer = null
    }
    inGap = false
  }

  function tick() {
    if (!looping.value) return
    if (!inGap && adapter.getCurrentTime() >= endSec) {
      // Reached the end of the segment → hold a silent gap the same length as the
      // segment, then replay from the start.
      adapter.pause()
      inGap = true
      gapTimer = setTimeout(
        () => {
          gapTimer = null
          inGap = false
          if (looping.value) adapter.seekTo(startSec) // seekTo also plays
        },
        Math.max(0, (endSec - startSec) * 1000),
      )
    }
    raf = requestAnimationFrame(tick)
  }

  function stop() {
    looping.value = false
    clearGap()
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  function start(s: number, e: number) {
    startSec = s
    endSec = e
    looping.value = true
    inGap = false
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
