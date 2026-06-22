<template>
  <div
    :class="$style.card"
    :style="{ left: `${x}px`, top: `${y - 8}px` }"
  >
    <p :class="$style.text">{{ phrase }}</p>
    <!-- Translation region (Story 2.2, UX-DR1): below phrase text, above actions.
         Never v-html — translation is third-party text (NFR15/XSS). -->
    <p v-if="translationState.status === 'loading'" :class="$style.translationLoading">…</p>
    <p v-else-if="translationState.status === 'done'" :class="$style.translation">
      {{ translationState.text }}
    </p>
    <p v-else-if="translationState.status === 'error'" :class="$style.translationError">
      Translation unavailable
    </p>
    <div :class="$style.actions">
      <button :class="[$style.btn, $style.btnPlay]" @click="$emit('play')">▶ Play</button>
      <button :class="[$style.btn, $style.btnSave]" @click="$emit('save')">Save</button>
      <button :class="[$style.btn, $style.btnDismiss]" @click="$emit('dismiss')">×</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { TranslationState } from '../lib/translation/use-translation'

defineProps<{
  phrase: string
  x: number
  y: number
  translationState: TranslationState
}>()

defineEmits<{
  play: []
  save: []
  dismiss: []
}>()
</script>

<style module>
.card {
  position: fixed;
  transform: translate(-50%, -100%);
  background: #1a1a1a;
  color: #fff;
  border-radius: 6px;
  padding: 8px 12px;
  min-width: 160px;
  max-width: 320px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
  pointer-events: auto;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 14px;
  line-height: 1.4;
  z-index: 1;
}

.text {
  margin: 0 0 6px;
  word-break: break-word;
}

.translationLoading {
  margin: 0 0 6px;
  font-size: 13px;
  color: #888;
}

.translation {
  margin: 0 0 6px;
  font-size: 13px;
  color: #ccc;
  word-break: break-word;
}

.translationError {
  margin: 0 0 6px;
  font-size: 12px;
  color: #777;
}

.actions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

.btn {
  cursor: pointer;
  border: none;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
}

.btnPlay {
  background: #444;
}

.btnPlay:hover {
  background: #555;
}

.btnSave {
  background: #e00;
}

.btnSave:hover {
  background: #ff2222;
}

.btnDismiss {
  background: transparent;
  color: #aaa;
  font-size: 16px;
  padding: 2px 8px;
}

.btnDismiss:hover {
  color: #fff;
}
</style>
