// Story 8.3 (FR30): the in-card karaoke clock. A thin rAF shell — all matching
// logic lives in the pure phrase-karaoke module. Runs ONLY while the capture
// popup's fragment is replaying or looping (useLoop's `active`), reading the same
// player clock the loop itself follows (so playback-rate changes track for free).
// During the loop's silent gap the clock rests a hair before the segment end, so
// the index naturally rests on the phrase's last word — same behavior as the
// strip's own gap handling. When playback is not active the index is −1 (no pill).
import { ref, watch, onScopeDispose, type Ref } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'
import { karaokeIndexAt } from '../capture/phrase-karaoke'

export function useFragmentKaraoke(
  adapter: VideoPlayerAdapter,
  active: Ref<boolean>,
  startsMs: () => number[] | undefined,
) {
  const karaokeIndex = ref(-1)
  let raf = 0

  const tick = () => {
    const starts = startsMs()
    karaokeIndex.value = starts ? karaokeIndexAt(starts, adapter.getCurrentTime() * 1000) : -1
    raf = requestAnimationFrame(tick)
  }

  watch(
    active,
    (on) => {
      if (on) {
        if (!raf) raf = requestAnimationFrame(tick)
      } else {
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        karaokeIndex.value = -1
      }
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  })

  return { karaokeIndex }
}
