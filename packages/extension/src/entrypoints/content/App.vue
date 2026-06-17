<template>
  <!-- Wrapper is pointer-events: none so clicks pass through to YouTube -->
  <div :class="$style.overlay">
    <p v-if="degraded" :class="$style.degraded">Subtitles not detected.</p>
    <PhraseCard
      v-if="selectedPhrase"
      :phrase="selectedPhrase.text"
      :x="selectedPhrase.x"
      :y="selectedPhrase.y"
      @play="onPlay"
      @save="onSave"
      @dismiss="clearSelection"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import PhraseCard from '../../components/PhraseCard.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { createCaptionTimestamps, findPlayerRoot } from '../../lib/capture/caption-timestamps'
import { useSubtitleCapture } from '../../lib/capture/use-subtitle-capture'

const degraded = ref(false)
const adapter = new YouTubePlayerAdapter()
const captionTimestamps = createCaptionTimestamps(() => adapter.getCurrentTime())

// Composable is always called (Vue hooks rules); capture events are naturally
// ignored when no caption container is present in the DOM.
const { selectedPhrase, clearSelection } = useSubtitleCapture(adapter, captionTimestamps)

onMounted(() => {
  if (!findPlayerRoot()) {
    degraded.value = true
  }
  document.addEventListener('keydown', onEscape)
  document.addEventListener('mousedown', onOutsideClick)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onEscape)
  document.removeEventListener('mousedown', onOutsideClick)
  captionTimestamps.disconnect()
})

function onPlay() {
  // Stub — wired in Story 1.3
}

function onSave() {
  // Stub — wired in Story 1.4
}

function onEscape(e: KeyboardEvent) {
  if (e.key === 'Escape') clearSelection()
}

function onOutsideClick(e: MouseEvent) {
  if (!selectedPhrase.value) return
  // Events from inside our shadow root include the shadow host ('say-again-ui')
  // in composedPath. A click on the card will have it; a click outside won't.
  const isInsideOurUi = e.composedPath().some(
    (el) => (el as Element).tagName?.toLowerCase() === 'say-again-ui',
  )
  if (!isInsideOurUi) clearSelection()
}
</script>

<style module>
.overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

.degraded {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(0, 0, 0, 0.7);
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 4px;
  pointer-events: none;
}
</style>
