<template>
  <!-- EXP-01 (AI shadowing). Appears above the rolling strip after a line is replayed:
       the viewer repeats that line out loud and immediately sees, word by word, what
       landed. Placement copies FirstCaptureHint (bottom-centred inside the player,
       above the strip), so it inherits the caption layer's behaviour for free.

       This file is placement and dismissal ONLY — the microphone, the scoring and the
       language picker are ShadowingControls, shared with the capture card.

       Pointer events are off for the whole overlay and re-enabled only on the things
       that are meant to be clicked — the strip beneath must stay clickable. -->
  <Transition :name="$style.fade" appear>
    <div v-if="line" :class="$style.panel">
      <div :class="$style.card">
        <ShadowingControls
          :line="line"
          :track-lang="trackLang"
          surface="strip_panel"
          @replay="emit('replay')"
          @attempt="emit('attempt', $event)"
        />
        <IconX
          :size="14"
          :class="$style.close"
          role="button"
          aria-label="Close"
          @click="emit('close')"
        />
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { IconX } from '@tabler/icons-vue'
import ShadowingControls from './ShadowingControls.vue'

defineProps<{
  /** The subtitle line being shadowed. Null closes the panel. */
  line: string | null
  /** The subtitle track's language code — what the recogniser listens for. */
  trackLang?: string
}>()

const emit = defineEmits<{
  /** Play the line again (the parent owns the player). */
  replay: []
  close: []
  /** One finished attempt, for the experiment's own counting. */
  attempt: [percent: number]
}>()
</script>

<style module>
.panel {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  /* Above the strip, same reasoning as FirstCaptureHint's 200px. */
  bottom: 232px;
  z-index: 7;
  display: flex;
  justify-content: center;
  width: 100%;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.card {
  position: relative;
  pointer-events: auto;
  max-width: 80%;
  background: rgba(16, 16, 18, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  padding: 10px 30px 10px 14px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  color: #fff;
}

.close {
  position: absolute;
  top: 8px;
  right: 8px;
  opacity: 0.7;
  cursor: pointer;
}

.close:hover {
  opacity: 1;
}

/* Fade transition. Referenced via :name="$style.fade". */
.fade:global(-enter-active),
.fade:global(-leave-active) {
  transition: opacity 140ms ease;
}

.fade:global(-enter-from),
.fade:global(-leave-to) {
  opacity: 0;
}
</style>
