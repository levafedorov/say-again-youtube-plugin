<template>
  <!-- Redesign control-bar "shadowing" pill — PRESENTATIONAL ONLY. Lives in the
       player control bar; shadowing by whole lines. Visual target:
       docs/mvp/dd/minimal-design-mockup.html (the control-bar `.pill`). White
       (untinted) pill vs the capture popup's blue pill. Buttons: back-to-now /
       play-again / loop, each with an INSTANT hover-label (.tip). NO microphone
       (T-52 deferred). `backToNowActive` turns the back-to-now icon accent-blue
       (it appears exactly when you've scrolled off the live line). Emits actions.
       Icons: @tabler/icons-vue. -->
  <span :class="$style.pill">
    <button
      :class="[$style.ib, backToNowActive && $style.ibActive]"
      aria-label="Back to now"
      title="Back to now"
      @click="emit('backToNow')"
    >
      <IconArrowBackUp :size="17" /><span :class="$style.tip">Back to now</span>
    </button>
    <button :class="$style.ib" aria-label="Play again" title="Play again" @click="emit('playAgain')">
      <IconRotate :size="17" /><span :class="$style.tip">Play again</span>
    </button>
    <button :class="[$style.ib, loopActive && $style.ibActive]" aria-label="Loop" title="Loop" @click="emit('loop')">
      <IconRepeat :size="17" /><span :class="$style.tip">Loop</span>
    </button>
  </span>
</template>

<script setup lang="ts">
import { IconArrowBackUp, IconRotate, IconRepeat } from '@tabler/icons-vue'

withDefaults(
  defineProps<{
    /** True once you've scrolled off the live line — "back to now" goes accent-blue. */
    backToNowActive?: boolean
    /** True while the whole-line Loop is running — the Loop icon goes accent-blue. */
    loopActive?: boolean
  }>(),
  { backToNowActive: false, loopActive: false },
)

const emit = defineEmits<{
  backToNow: []
  playAgain: []
  loop: []
}>()
</script>

<style module>
.pill {
  --accent: #3ea6ff;

  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 1.5px solid rgba(255, 255, 255, 0.5);
  border-radius: 999px;
  padding: 3px 5px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.ib {
  all: unset;
  position: relative;
  cursor: pointer;
  color: #fff;
  display: flex;
  align-items: center;
  padding: 4px 6px;
  border-radius: 999px;
  transition: background 0.12s;
}

.ib:hover {
  background: rgba(255, 255, 255, 0.14);
}

.ibActive {
  color: var(--accent);
}

/* Instant hover label (UX risk 2.1). DD-15(b): this pill lives in the bottom control
   bar, so the label renders ABOVE the button (within the player clip) — inline, no
   portal, DD-03 intact. The capture popup's identical label stays BELOW because that
   popup floats mid-player where a below-label has room. */
.tip {
  position: absolute;
  bottom: calc(100% + 7px);
  left: 50%;
  transform: translateX(-50%);
  background: rgba(20, 20, 22, 0.96);
  color: #fff;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 6px;
  white-space: nowrap;
  /* Cap the height to the content: inside YouTube's control-bar host the tip was
     getting stretched vertically into a tall box (over-constrained by the tall flex
     host). fit-content forces content height regardless of the containing block. */
  height: fit-content;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  z-index: 9;
}

.ib:hover .tip {
  opacity: 1;
}
</style>
