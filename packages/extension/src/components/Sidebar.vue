<template>
  <!-- Inline inside the shadow host (no teleport — DD-03); a fixed-position
       overlay over YouTube's right column, not a DOM-integrated dock. -->
  <aside :class="[$style.panel, uiStore.sidebarOpen ? $style.open : $style.collapsed]">
    <div :class="$style.header">
      <span v-if="uiStore.sidebarOpen" :class="$style.brand">SayAgain</span>
      <button
        :class="$style.toggle"
        :aria-label="uiStore.sidebarOpen ? 'Collapse SayAgain panel' : 'Expand SayAgain panel'"
        @click="uiStore.toggleSidebar()"
      >
        {{ uiStore.sidebarOpen ? '▶' : '◀' }}
      </button>
    </div>

    <div v-if="uiStore.sidebarOpen" :class="$style.body">
      <label :class="$style.filter">
        <input
          type="checkbox"
          :checked="uiStore.currentVideoOnly"
          @change="uiStore.setCurrentVideoOnly(($event.target as HTMLInputElement).checked)"
        />
        Current video only
      </label>

      <!-- Non-blocking messages for sidebar-originated actions (DD §4.9). -->
      <p v-if="navigatingAway" :class="$style.notice">Loading the saved video…</p>
      <p v-else-if="actionError" :class="$style.notice">{{ actionError }}</p>

      <p v-if="visibleCards.length === 0" :class="$style.empty">
        Select a subtitle phrase to save it here.
      </p>

      <ul v-else :class="$style.list">
        <li v-for="card in visibleCards" :key="card.id" :class="$style.card">
          <p :class="$style.phrase">{{ card.phrase_text }}</p>
          <p :class="$style.title">{{ card.video_title }}</p>
          <div :class="$style.actions">
            <button :class="$style.play" @click="onPlay(card)">▶ Play</button>
            <button
              :class="$style.delete"
              aria-label="Delete phrase"
              @click="onDelete(card)"
            >×</button>
          </div>
        </li>
      </ul>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, onUnmounted } from 'vue'
import type { VideoPlayerAdapter } from '../lib/adapters/video-player-adapter'
import type { StoredCard } from '../lib/storage/card'
import { usePhrasesStore } from '../stores/phrases'
import { useUiStore } from '../stores/ui'

const props = defineProps<{ adapter: VideoPlayerAdapter }>()

const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()

// Read once at setup. The Vue app re-mounts per /watch SPA navigation (Story
// 1.1), so this re-reads the new video on each navigation — which is what makes
// the "current video only" filter auto-update without a page reload (AC 8).
const currentVideoId = props.adapter.getCurrentVideoInfo().videoId

const visibleCards = computed(() =>
  uiStore.currentVideoOnly ? phrasesStore.cardsForVideo(currentVideoId) : phrasesStore.byNewest,
)

// Interim non-blocking feedback (mirrors App.vue's replayError discipline:
// a ref + ~3 s auto-hide timer cleared on unmount).
const actionError = ref<string | null>(null)
const navigatingAway = ref(false)
let errorTimer: ReturnType<typeof setTimeout> | null = null
let navTimer: ReturnType<typeof setTimeout> | null = null

function flashError(message: string) {
  if (errorTimer !== null) clearTimeout(errorTimer)
  actionError.value = message
  errorTimer = setTimeout(() => {
    actionError.value = null
    errorTimer = null
  }, 3000)
}

function onPlay(card: StoredCard) {
  if (props.adapter.getCurrentVideoInfo().videoId === card.video_id) {
    // Same video → direct seek of YouTube's own player (≤1 s, ±1 s — AC 4).
    if (!props.adapter.seekTo(card.timestamp_seconds)) {
      flashError("Couldn't replay — player not found.")
    }
  } else {
    // Different video → full page reload (T-10). Paint the brief hint first,
    // then navigate (the reload discards the page, so the hint is short-lived).
    navigatingAway.value = true
    navTimer = setTimeout(() => props.adapter.navigateTo(card.video_url, card.timestamp_seconds), 150)
  }
}

async function onDelete(card: StoredCard) {
  try {
    await phrasesStore.remove(card.id)
  } catch {
    flashError("Couldn't delete — try again.")
  }
}

onUnmounted(() => {
  if (errorTimer !== null) clearTimeout(errorTimer)
  // Drop a pending cross-video navigation so it can't fire after teardown and
  // yank the user to the saved video once they've already navigated elsewhere.
  if (navTimer !== null) clearTimeout(navTimer)
})
</script>

<style module>
.panel {
  position: fixed;
  top: 70px;
  right: 0;
  bottom: 16px;
  display: flex;
  flex-direction: column;
  background: #1a1a1a;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 14px;
  border-radius: 8px 0 0 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
  pointer-events: auto;
  z-index: 1;
  overflow: hidden;
}

.open {
  width: 320px;
}

.collapsed {
  width: auto;
  bottom: auto;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid #333;
  flex: 0 0 auto;
}

.brand {
  font-weight: 700;
}

.toggle {
  cursor: pointer;
  border: none;
  background: transparent;
  color: #aaa;
  font-size: 14px;
  padding: 2px 6px;
}

.toggle:hover {
  color: #fff;
}

.body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 8px 12px 12px;
}

.filter {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #ccc;
  margin-bottom: 8px;
  cursor: pointer;
}

.notice {
  margin: 0 0 8px;
  font-size: 13px;
  color: #ffd27f;
}

.empty {
  margin: 8px 0;
  font-size: 13px;
  color: #aaa;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  min-height: 0;
}

.card {
  border-bottom: 1px solid #2a2a2a;
  padding: 10px 0;
}

.phrase {
  margin: 0 0 4px;
  font-weight: 700;
  word-break: break-word;
}

.title {
  margin: 0 0 8px;
  font-size: 12px;
  color: #999;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.play {
  flex: 1 1 auto;
  cursor: pointer;
  border: none;
  border-radius: 4px;
  padding: 6px 10px;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
  background: #444;
}

.play:hover {
  background: #555;
}

.delete {
  flex: 0 0 auto;
  cursor: pointer;
  border: none;
  background: transparent;
  color: #aaa;
  font-size: 16px;
  padding: 2px 8px;
}

.delete:hover {
  color: #fff;
}
</style>
