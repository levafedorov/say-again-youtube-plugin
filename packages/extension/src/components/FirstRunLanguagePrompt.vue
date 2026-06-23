<template>
  <!-- Inline fixed-position overlay (no <Teleport>, no Reka portal — DD-03 / AC 9).
       Stays inside the say-again-ui shadow host so onOutsideClick in App.vue
       correctly treats clicks here as "inside" (composedPath includes say-again-ui). -->
  <div :class="$style.backdrop" @mousedown.self="onDismiss">
    <div :class="$style.card" role="dialog" aria-modal="true" aria-labelledby="frp-title" @keydown.esc.stop="onDismiss">
      <button :class="$style.close" aria-label="Dismiss" @click="onDismiss">×</button>
      <p id="frp-title" :class="$style.title">Choose your native language</p>
      <p :class="$style.subtitle">Translations will appear in this language.</p>
      <LanguagePicker v-model="selectedCode" />
      <button
        :class="$style.confirm"
        :disabled="!selectedCode"
        @click="onConfirm"
      >
        Confirm
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { SupportedLanguageCode } from '@say-again/shared'
import LanguagePicker from './LanguagePicker.vue'

const emit = defineEmits<{
  confirm: [code: SupportedLanguageCode]
  dismiss: []
}>()

const selectedCode = ref<SupportedLanguageCode | null>(null)

function onConfirm() {
  if (selectedCode.value) {
    emit('confirm', selectedCode.value)
  }
}

function onDismiss() {
  emit('dismiss')
}
</script>

<style module>
/* Full-viewport semi-transparent backdrop; pointer-events: auto so it intercepts
   clicks (AC 7: dismissing prompt on backdrop click); inside say-again-ui shadow
   host, so composedPath guard in App.vue treats all interactions as "inside". */
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  pointer-events: auto;
}

.card {
  position: relative;
  background: #1a1a1a;
  color: #fff;
  border-radius: 8px;
  padding: 20px 20px 16px;
  width: 300px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.7);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  /* No overflow: hidden — allows LanguagePicker dropdown to extend beyond card */
}

.close {
  position: absolute;
  top: 8px;
  right: 10px;
  background: transparent;
  border: none;
  color: #aaa;
  font-size: 18px;
  cursor: pointer;
  padding: 2px 6px;
  line-height: 1;
}

.close:hover {
  color: #fff;
}

.title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 700;
}

.subtitle {
  margin: 0 0 12px;
  font-size: 13px;
  color: #aaa;
}

.confirm {
  display: block;
  width: 100%;
  margin-top: 12px;
  padding: 8px;
  background: #3b82f6;
  color: #fff;
  border: none;
  border-radius: 4px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.confirm:hover:not(:disabled) {
  background: #2563eb;
}

.confirm:disabled {
  background: #333;
  color: #666;
  cursor: not-allowed;
}
</style>
