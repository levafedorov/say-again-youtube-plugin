<template>
  <div
    v-if="phrase"
    class="say-again-card"
    :style="{ left: `${phrase.x}px`, top: `${phrase.y - 8}px` }"
  >
    <p class="say-again-card__text">{{ phrase.text }}</p>
    <div class="say-again-card__actions">
      <button class="say-again-card__btn say-again-card__btn--play" @click="replay">▶ Play</button>
      <button class="say-again-card__btn say-again-card__btn--save" @click="save">Save</button>
      <button class="say-again-card__btn say-again-card__btn--dismiss" @click="emit('dismiss')">✕</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usePhrasesStore } from '../store/phrases'
import { useYoutubePlayer } from '../composables/useYoutubePlayer'
import type { SelectedPhrase } from '../composables/useSubtitleSelection'

const props = defineProps<{ phrase: SelectedPhrase | null }>()
const emit = defineEmits<{ dismiss: [] }>()

const store = usePhrasesStore()
const { seekTo, getCurrentVideoInfo } = useYoutubePlayer()

function replay() {
  if (!props.phrase) return
  seekTo(props.phrase.timestamp)
}

function save() {
  if (!props.phrase) return
  const info = getCurrentVideoInfo()
  store.save({ text: props.phrase.text, timestamp: props.phrase.timestamp, ...info })
  emit('dismiss')
}
</script>

<style>
.say-again-card {
  position: fixed;
  transform: translate(-50%, -100%);
  z-index: 9999;
  background: #1a1a1a;
  color: #fff;
  border-radius: 8px;
  padding: 10px 12px;
  min-width: 200px;
  max-width: 320px;
  box-shadow: 0 4px 16px rgba(0,0,0,0.5);
  font-family: sans-serif;
  font-size: 14px;
}
.say-again-card__text {
  margin: 0 0 8px;
  line-height: 1.4;
}
.say-again-card__actions {
  display: flex;
  gap: 6px;
}
.say-again-card__btn {
  flex: 1;
  padding: 4px 8px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.say-again-card__btn--play { background: #444; color: #fff; }
.say-again-card__btn--save { background: #ff0000; color: #fff; }
.say-again-card__btn--dismiss { flex: 0; background: transparent; color: #aaa; }
</style>
