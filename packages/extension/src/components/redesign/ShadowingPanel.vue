<template>
  <!-- EXP-01 (AI shadowing). Appears above the rolling strip after a line is replayed:
       the viewer repeats that line out loud and immediately sees, word by word, what
       landed. Placement copies FirstCaptureHint (bottom-centred inside the player,
       above the strip), so it inherits the caption layer's behaviour for free.

       Pointer events are off for the whole overlay and re-enabled only on the things
       that are meant to be clicked — the strip beneath must stay clickable. -->
  <Transition :name="$style.fade" appear>
    <div v-if="line" :class="$style.panel">
      <div :class="$style.card">
        <!-- The verdict, or the line itself while we have no verdict yet. -->
        <p :class="$style.line">
          <template v-if="score">
            <span
              v-for="(w, i) in score.words"
              :key="i"
              :class="w.hit ? $style.hit : $style.miss"
            >{{ w.text }}{{ ' ' }}</span>
          </template>
          <template v-else>{{ line }}</template>
        </p>

        <div :class="$style.row">
          <button :class="[$style.btn, $style.ghost]" @click="emit('replay')">
            <IconPlayerPlayFilled :size="14" />
            Listen
          </button>

          <button
            :class="[$style.btn, state === 'listening' ? $style.live : $style.primary]"
            :disabled="state === 'scoring'"
            @click="onMic"
          >
            <IconMicrophoneFilled :size="14" />
            {{ micLabel }}
          </button>

          <span v-if="score" :class="[$style.score, $style[scoreTone]]">{{ score.percent }}%</span>
          <span v-else-if="message" :class="$style.message">{{ message }}</span>

          <IconX :size="14" :class="$style.close" role="button" aria-label="Close" @click="emit('close')" />
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { IconMicrophoneFilled, IconPlayerPlayFilled, IconX } from '@tabler/icons-vue'
import { scoreAttempt, type ShadowingScore } from '../../lib/shadowing/score'
import { createRecognizer, type ShadowingFailure } from '../../lib/shadowing/recognizer'

const props = defineProps<{
  /** The subtitle line being shadowed. Null closes the panel. */
  line: string | null
}>()

const emit = defineEmits<{
  /** Play the line again (the parent owns the player). */
  replay: []
  close: []
  /** One finished attempt, for the experiment's own counting. */
  attempt: [percent: number]
}>()

type State = 'idle' | 'listening' | 'scoring'

const state = ref<State>('idle')
const score = ref<ShadowingScore | null>(null)
const message = ref<string | null>(null)
const recognizer = createRecognizer()

// A new line means a new attempt: never show the previous line's verdict against it.
watch(
  () => props.line,
  () => {
    recognizer.stop()
    state.value = 'idle'
    score.value = null
    message.value = null
  },
)

const micLabel = computed(() =>
  state.value === 'listening' ? 'Listening…' : score.value ? 'Try again' : 'Repeat it',
)

/** Green / amber / red. Returns the MODULE KEY — `$style` exists in the template only. */
const scoreTone = computed<'good' | 'fair' | 'poor'>(() => {
  const p = score.value?.percent ?? 0
  if (p >= 80) return 'good'
  if (p >= 50) return 'fair'
  return 'poor'
})

/** One sentence per failure — plain, and never blaming the viewer for our own gaps. */
function explain(failure: ShadowingFailure): string {
  switch (failure) {
    case 'denied':
      return 'Microphone blocked — allow it in the address bar to try.'
    case 'no-microphone':
      return 'No microphone found.'
    case 'silence':
      return "Didn't catch that — say the line out loud."
    case 'offline':
      return 'No connection — speech needs the internet.'
    case 'unsupported':
      return 'This browser cannot listen.'
    default:
      return 'Something went wrong — try once more.'
  }
}

async function onMic() {
  if (state.value === 'listening') {
    recognizer.stop()
    return
  }
  const line = props.line
  if (!line) return

  score.value = null
  message.value = null
  state.value = 'listening'
  try {
    const heard = await recognizer.listen()
    state.value = 'scoring'
    const result = scoreAttempt(line, heard)
    score.value = result
    emit('attempt', result.percent)
  } catch (failure) {
    message.value = explain(failure as ShadowingFailure)
  } finally {
    state.value = 'idle'
  }
}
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
  pointer-events: auto;
  max-width: 80%;
  background: rgba(16, 16, 18, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  padding: 10px 14px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  color: #fff;
}

.line {
  margin: 0 0 8px;
  font-size: 15px;
  line-height: 1.4;
  text-align: center;
}

.hit {
  color: #57d97f;
}

.miss {
  color: #ff6b6b;
  text-decoration: underline;
  text-decoration-style: wavy;
  text-underline-offset: 3px;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: center;
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 12px;
  cursor: pointer;
  color: #fff;
}

.btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.ghost {
  background: rgba(255, 255, 255, 0.14);
}

.primary {
  background: #3ea6ff;
}

.live {
  background: #e0334c;
  animation: pulse 1.1s ease-in-out infinite;
}

.score {
  font-size: 18px;
  font-weight: 700;
  min-width: 44px;
  text-align: right;
}

.good {
  color: #57d97f;
}

.fair {
  color: #ffc857;
}

.poor {
  color: #ff6b6b;
}

.message {
  font-size: 12px;
  opacity: 0.85;
  max-width: 280px;
}

.close {
  opacity: 0.7;
  cursor: pointer;
}

.close:hover {
  opacity: 1;
}

@keyframes pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(224, 51, 76, 0.55); }
  50% { box-shadow: 0 0 0 7px rgba(224, 51, 76, 0); }
}

.fade:global(-enter-active),
.fade:global(-leave-active) {
  transition: opacity 140ms ease;
}

.fade:global(-enter-from),
.fade:global(-leave-to) {
  opacity: 0;
}
</style>
