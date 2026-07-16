<template>
  <!-- Rolling-subtitles prototype Step 1 — DEV ONLY instrumentation overlay.
       Proves the full transcript is captured and correctly timed against
       playback. Renders NO strip and does NOT touch the native caption line. -->
  <div :class="$style.overlay" aria-hidden="true">
    <div :class="$style.row">
      <span :class="$style.tag">SayAgain · transcript spike</span>
    </div>
    <div :class="$style.row">
      transcript:
      <b :class="store.captured ? $style.ok : $style.miss">{{ store.captured ? 'CAPTURED' : 'none' }}</b>
    </div>
    <div :class="$style.row">
      lines: <b>{{ store.lineCount }}</b> · words: <b>{{ store.wordCount }}</b>
      · <span :class="$style.dim">{{ store.perWord ? 'per-word (ASR)' : 'line-level' }}</span>
    </div>
    <div :class="$style.row">
      t = <b>{{ currentSec.toFixed(2) }}s</b> ({{ Math.round(currentMs) }} ms)
    </div>
    <div :class="$style.row">
      word:
      <b :class="$style.word">{{ currentWord ?? '—' }}</b>
      <span :class="$style.dim">[{{ currentIndex >= 0 ? currentIndex : '–' }}]</span>
    </div>
    <div :class="$style.row">
      startMs = <b>{{ currentWordStartMs != null ? Math.round(currentWordStartMs) : '—' }}</b>
      <template v-if="currentWordStartMs != null">
        · Δ = <b :class="withinBar ? $style.ok : $style.warn">{{ driftMs >= 0 ? '+' : '' }}{{ Math.round(driftMs) }} ms</b>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import type { VideoPlayerAdapter } from '../../lib/adapters/video-player-adapter'
import { useTranscriptStore } from '../../stores/transcript'

const props = defineProps<{ adapter: VideoPlayerAdapter }>()
const store = useTranscriptStore()

// The ±150 ms karaoke accuracy bar from the feasibility doc (§4.1). Δ is how far
// the current playback time sits past the chosen word's spoken start.
const BAR_MS = 150

// rAF-driven live playback clock; a ref so the template stays reactive.
const currentSec = ref(0)
const currentMs = computed(() => currentSec.value * 1000)

/** Last word whose spoken start is at/just-before now — the current word. O(log n). */
function findCurrentWordIndex(startsMs: number[], tMs: number): number {
  let lo = 0
  let hi = startsMs.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (startsMs[mid] <= tMs) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

// Cached once per transcript change (not per frame) so the rAF loop only pays for
// the O(log n) search, matching the feasibility perf note (§6).
const starts = computed(() => store.words.map((w) => w.startMs))

const currentIndex = computed(() => {
  if (!starts.value.length) return -1
  return findCurrentWordIndex(starts.value, currentMs.value)
})

const currentWord = computed(() => {
  const i = currentIndex.value
  return i >= 0 ? store.words[i].w : null
})

const currentWordStartMs = computed(() => {
  const i = currentIndex.value
  return i >= 0 ? store.words[i].startMs : null
})

// Δ: currentTime*1000 − chosen startMs. Near 0 the moment a word begins; grows
// until the next word takes over. |Δ| within the bar = accurate karaoke timing.
const driftMs = computed(() =>
  currentWordStartMs.value != null ? currentMs.value - currentWordStartMs.value : 0,
)
const withinBar = computed(() => Math.abs(driftMs.value) <= BAR_MS)

let raf = 0
function tick() {
  currentSec.value = props.adapter.getCurrentTime()
  raf = requestAnimationFrame(tick)
}

onMounted(() => {
  raf = requestAnimationFrame(tick)
})
onUnmounted(() => {
  if (raf) cancelAnimationFrame(raf)
})
</script>

<style module>
.overlay {
  position: fixed;
  bottom: 12px;
  left: 12px;
  z-index: 2147483647;
  pointer-events: none;
  background: rgba(0, 0, 0, 0.82);
  color: #e8e8e8;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  max-width: 320px;
  user-select: none;
}
.row {
  white-space: nowrap;
}
.tag {
  color: #9ecbff;
  font-weight: 700;
  letter-spacing: 0.3px;
}
.dim {
  color: #9a9a9a;
}
.ok {
  color: #7ee081;
}
.warn {
  color: #ffcf6b;
}
.miss {
  color: #ff8a80;
}
.word {
  color: #ecc79c;
}
</style>
