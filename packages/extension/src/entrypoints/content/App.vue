<template>
  <!-- Wrapper is pointer-events: none so clicks pass through to YouTube -->
  <div :class="$style.overlay">
    <!-- Phrase-card feedback stays inline (not in the sidebar): it must work
         when the sidebar is collapsed, since the card is used independently of
         the panel. The sidebar (Story 1.5) carries its own messages for its own
         actions (DD §4.9). -->
    <p v-if="degraded" :class="$style.degraded">Subtitles not detected.</p>
    <p v-else-if="replayError" :class="$style.degraded">Couldn't replay — player not found.</p>
    <p v-else-if="saved" :class="$style.degraded">Saved.</p>
    <p v-else-if="saveError" :class="$style.degraded">Couldn't save — try again.</p>
    <p v-else-if="limitReached" :class="$style.degraded">Limit reached — delete a card to save more.</p>
    <PhraseCard
      v-if="selectedPhrase"
      :phrase="selectedPhrase.text"
      :x="selectedPhrase.x"
      :y="selectedPhrase.y"
      @play="onPlay"
      @save="onSave"
      @dismiss="clearSelection"
    />
    <Sidebar :adapter="adapter" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import PhraseCard from '../../components/PhraseCard.vue'
import Sidebar from '../../components/Sidebar.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { createMainWorldBodyTimingSource } from '../../lib/capture/transcript-source-mainworld-body'
import { useSubtitleCapture } from '../../lib/capture/use-subtitle-capture'
import { useHoverToPause } from '../../lib/capture/use-hover-to-pause'
import { usePhrasesStore, CardLimitReachedError } from '../../stores/phrases'
import { useUiStore } from '../../stores/ui'
import { useSettingsStore } from '../../stores/settings'

const degraded = ref(false)
const replayError = ref(false)
let replayErrorTimer: ReturnType<typeof setTimeout> | null = null
// Inline Save feedback (mirrors the replayError pattern). Stays inline rather
// than moving to the sidebar so it works while the panel is collapsed.
const saved = ref(false)
const saveError = ref(false)
// Limit-reached is a fourth mutually-exclusive banner (Story 1.7) — informational
// only, no Upgrade affordance (that's Story 4.2). Shares the saveFeedbackTimer.
const limitReached = ref(false)
let saveFeedbackTimer: ReturnType<typeof setTimeout> | null = null
const adapter = new YouTubePlayerAdapter()
const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
const settingsStore = useSettingsStore()
// PROTOTYPE: json3 transcript via main-world sniffer (raw response body).
const timingSource = createMainWorldBodyTimingSource()

// Composable is always called (Vue hooks rules); capture events are naturally
// ignored when no caption container is present in the DOM.
const { selectedPhrase, clearSelection } = useSubtitleCapture(adapter, timingSource)

// Hover-to-pause (Story 1.6). The getter is re-read at each pointer event, so the
// live setting always wins (immediate effect, AC 5). Reuses the single adapter.
useHoverToPause(adapter, () => settingsStore.hoverToPause)

watch(selectedPhrase, () => {
  clearReplayError()
  clearSaveFeedback()
})

onMounted(() => {
  if (!adapter.getPlayerRoot()) {
    degraded.value = true
  }
  phrasesStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate phrases', err))
  uiStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate UI state', err))
  settingsStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate settings', err))
  document.addEventListener('keydown', onEscape)
  document.addEventListener('mousedown', onOutsideClick)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onEscape)
  document.removeEventListener('mousedown', onOutsideClick)
  timingSource.disconnect()
  clearReplayError()
  clearSaveFeedback()
})

function clearReplayError() {
  if (replayErrorTimer !== null) {
    clearTimeout(replayErrorTimer)
    replayErrorTimer = null
  }
  replayError.value = false
}

function clearSaveFeedback() {
  if (saveFeedbackTimer !== null) {
    clearTimeout(saveFeedbackTimer)
    saveFeedbackTimer = null
  }
  saved.value = false
  saveError.value = false
  limitReached.value = false
}

// Show exactly one transient save message; clearing replay error keeps the
// interim banners mutually exclusive (final home is the sidebar, Story 1.5).
function flashSaveFeedback(target: 'saved' | 'error' | 'limit') {
  clearReplayError()
  clearSaveFeedback()
  if (target === 'saved') saved.value = true
  else if (target === 'limit') limitReached.value = true
  else saveError.value = true
  saveFeedbackTimer = setTimeout(clearSaveFeedback, 3000)
}

function onPlay() {
  if (!selectedPhrase.value) return
  const ok = adapter.seekTo(selectedPhrase.value.timestamp)
  if (!ok) {
    clearSaveFeedback()
    clearReplayError()
    replayError.value = true
    replayErrorTimer = setTimeout(clearReplayError, 3000)
  }
}

// Guards against re-entry: a second Save click while the first write is still
// in flight would otherwise persist a duplicate card and race repo.add's
// read-modify-write (last write wins → lost card).
let saving = false

async function onSave() {
  if (!selectedPhrase.value || saving) return
  // Up-front limit check: instant point-of-action feedback (the card can float
  // over the video with the sidebar collapsed, so the sidebar notice alone
  // isn't enough), and the normal path — no error-as-control-flow, no write.
  if (phrasesStore.atLimit) {
    flashSaveFeedback('limit')
    return
  }
  saving = true
  try {
    // Await the completed write before confirming — NFR7 requires the
    // "Saved" message appears only after the local write resolves, never
    // optimistically. The card stays open (Story 1.3 keep-open decision):
    // the user dismisses via Esc / outside-click / "×".
    await phrasesStore.save(selectedPhrase.value, adapter.getCurrentVideoInfo())
    flashSaveFeedback('saved')
  } catch (e) {
    // The store is authoritative (Task 2) — map its limit guard back to the
    // limit banner rather than a generic "Couldn't save" (defense-in-depth).
    if (e instanceof CardLimitReachedError) flashSaveFeedback('limit')
    else flashSaveFeedback('error')
  } finally {
    saving = false
  }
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
