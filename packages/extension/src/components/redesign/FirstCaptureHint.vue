<template>
  <!-- Redesign first-capture hint — PRESENTATIONAL ONLY. A one-time nudge that
       teaches the core gesture (select a phrase in the subtitles) without adding
       any permanent UI. Visual target: docs/mvp/dd/minimal-design-first-capture-hint.html.
       Meant to be placed inside a position: relative player container; it pins
       itself bottom-center, just above the subtitle line, and points down at it.
       Driven by `visible`; the X emits `dismiss` (the parent hides it for good).
       Icons: @tabler/icons-vue (redesign standard). -->
  <Transition :name="$style.fade">
    <div v-if="visible" :class="$style.coach">
      <span :class="$style.pill">
        <IconCursorText :size="15" />
        Select a phrase to save it
        <IconX :size="13" :class="$style.x" role="button" aria-label="Dismiss" @click="emit('dismiss')" />
      </span>
      <IconCaretDownFilled :size="15" :class="$style.arrow" />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { IconCursorText, IconX, IconCaretDownFilled } from '@tabler/icons-vue'

withDefaults(
  defineProps<{
    /** Whether the hint is shown. The parent hides it after the first save or X. */
    visible?: boolean
  }>(),
  { visible: true },
)

const emit = defineEmits<{
  dismiss: []
}>()
</script>

<style module>
.coach {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  /* Sit ABOVE the rolling subtitle strip (its subzone is bottom:90 + height:124 → the
     lines occupy ~90–214px, current line centred ~152px) so the pill points DOWN at the
     line instead of covering it. Tunable. */
  bottom: 200px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.pill {
  display: flex;
  align-items: center;
  gap: 8px;
  background: rgba(62, 166, 255, 0.95);
  color: #fff;
  font-size: 12px;
  padding: 6px 12px;
  border-radius: 999px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
  white-space: nowrap;
  animation: bob 1.6s ease-in-out infinite;
}

.x {
  opacity: 0.85;
  cursor: pointer;
  /* The caption-layer host is pointer-events:none so the bobbing pill never eats
     clicks meant for the subtitle beneath it; the X re-enables them for itself so
     the user can dismiss the hint. */
  pointer-events: auto;
}

.x:hover {
  opacity: 1;
}

.arrow {
  color: #3ea6ff;
  margin-top: -1px;
}

@keyframes bob {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(3px);
  }
}

/* Fade transition (mockup: opacity .25s). Referenced via :name="$style.fade". */
.fade:global(-enter-active),
.fade:global(-leave-active) {
  transition: opacity 0.25s ease;
}

.fade:global(-enter-from),
.fade:global(-leave-to) {
  opacity: 0;
}
</style>
