<template>
  <!-- EXP-01 (AI shadowing) — the repeat-out-loud control itself, with no opinion about
       where it sits. Two hosts today: ShadowingPanel (over the strip, after a line is
       replayed) and CapturePopup (on the phrase the viewer just picked). Everything the
       microphone needs lives here rather than in props, so a host adds shadowing with one
       tag and no wiring; the hosts differ only in what they already show for themselves —
       hence `showTarget` (the card prints the phrase above us) and `showListen` (the card
       has its own Play again). The language is not among them: it is the subtitle
       track's, handed down as `trackLang`, because the viewer is repeating that text. -->
  <div :class="$style.wrap">
    <!-- The attempt, scored word by word. The target text is shown only where the host
         does not already print it — otherwise the same sentence would appear twice. -->
    <p v-if="score" :class="$style.line">
      <span
        v-for="(w, i) in score.words"
        :key="i"
        :class="w.hit ? $style.hit : $style.miss"
      >{{ w.text }}{{ ' ' }}</span>
    </p>
    <p v-else-if="showTarget && line" :class="$style.line">{{ line }}</p>

    <div :class="$style.row">
      <button v-if="showListen" :class="[$style.btn, $style.ghost]" @click="emit('replay')">
        <IconPlayerPlayFilled :size="14" />
        Listen
      </button>

      <button
        :class="[$style.btn, state === 'listening' ? $style.live : $style.primary]"
        :disabled="state === 'scoring' || !line"
        @click="onMic"
      >
        <IconMicrophoneFilled :size="14" />
        {{ micLabel }}
      </button>

      <span v-if="score" :class="[$style.score, $style[scoreTone]]">{{ score.percent }}%</span>
      <span v-else-if="message" :class="$style.message">{{ message }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { IconMicrophoneFilled, IconPlayerPlayFilled } from '@tabler/icons-vue'
import { scoreAttempt, type ShadowingScore } from '../../lib/shadowing/score'
import {
  createRecognizer,
  type Recognizer,
  type ShadowingFailure,
} from '../../lib/shadowing/recognizer'
import { toRecognitionLang } from '../../lib/shadowing/lang'
import { track } from '../../lib/analytics/track'

const props = withDefaults(
  defineProps<{
    /** The text to repeat. Null/empty disables the microphone. */
    line: string | null
    /** Offer a "Listen" button. Off where the host already has its own replay. */
    showListen?: boolean
    /** Print the target text above the controls. Off where the host already prints it. */
    showTarget?: boolean
    /** The subtitle track's own language code, straight from the transcript store.
     *  Empty/unknown falls back to English inside `toRecognitionLang`. */
    trackLang?: string
    /** Which host this is, for the analytics events. The two are counted apart because
     *  they answer different questions: the strip panel is offered to everyone who
     *  clicks a line, the card only to someone who already picked a phrase. */
    surface: 'strip_panel' | 'capture_card'
  }>(),
  { showListen: true, showTarget: true, trackLang: '' },
)

const emit = defineEmits<{
  /** Play the target again — the host owns the player. */
  replay: []
  /** One finished attempt, for the experiment's own counting. */
  attempt: [percent: number]
}>()

type State = 'idle' | 'listening' | 'scoring'

const state = ref<State>('idle')
const score = ref<ShadowingScore | null>(null)
const message = ref<string | null>(null)

// What the recogniser listens for: the language of the very text being repeated.
const lang = computed(() => toRecognitionLang(props.trackLang))

// Rebuilt per attempt so a track change takes effect on the very next press rather than
// the one after it. Held so a new target (or a second press) can abort a live listen.
let recognizer: Recognizer | null = null

// A new target means a new attempt: never show the previous one's verdict against it.
watch(
  () => props.line,
  () => {
    recognizer?.stop()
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
      return "Didn't catch that — say it out loud."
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
    recognizer?.stop()
    return
  }
  const line = props.line
  if (!line) return

  score.value = null
  message.value = null
  state.value = 'listening'
  recognizer = createRecognizer(lang.value)
  // Raised on the PRESS, not on the outcome: whether anybody reaches for the microphone
  // at all is the question this experiment exists to answer, and an attempt that ends in
  // a denied permission still answers it.
  track('shadowing_started', { surface: props.surface, lang: lang.value })
  try {
    const heard = await recognizer.listen()
    state.value = 'scoring'
    const result = scoreAttempt(line, heard)
    score.value = result
    track('shadowing_scored', {
      surface: props.surface,
      lang: lang.value,
      percent: result.percent,
      word_count: result.words.length,
    })
    emit('attempt', result.percent)
  } catch (failure) {
    message.value = explain(failure as ShadowingFailure)
    track('shadowing_failed', {
      surface: props.surface,
      lang: lang.value,
      reason: failure as ShadowingFailure,
    })
  } finally {
    state.value = 'idle'
  }
}
</script>

<style module>
.wrap {
  pointer-events: auto;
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
  flex-wrap: wrap;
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

@keyframes pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(224, 51, 76, 0.55);
  }
  50% {
    box-shadow: 0 0 0 7px rgba(224, 51, 76, 0);
  }
}
</style>
