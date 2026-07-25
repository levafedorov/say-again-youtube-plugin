<template>
  <!-- The media half of a review card (UX-DR-22, DD-25, FR37).
       Frames the backend's relay page, which frames the YouTube player — the only
       arrangement YouTube will actually play inside a youtube.com document (A-21).
       Emits `unavailable` the moment playback is impossible, so the card can fall back
       to text only; it NEVER blocks reveal or rating. -->
  <div :class="$style.media">
    <iframe
      ref="frameRef"
      :src="relayUrl"
      :class="$style.frame"
      allow="autoplay; encrypted-media"
      title="Saved moment"
      data-testid="review-player-frame"
      @load="onFrameLoad"
    />

    <span v-if="playing" :class="$style.chip" data-testid="review-playing-chip">
      <span :class="$style.dot" />
      Playing the moment
    </span>

    <span :class="$style.controls">
      <button
        type="button"
        :class="$style.ctl"
        aria-label="Play again"
        title="Play again"
        data-testid="review-replay"
        @click="replay"
      >
        <IconRotate :size="14" />
      </button>
      <button
        type="button"
        :class="[$style.ctl, looping && $style.ctlOn]"
        :aria-pressed="looping"
        aria-label="Loop"
        title="Loop"
        data-testid="review-loop"
        @click="toggleLoop"
      >
        <IconRepeat :size="14" />
      </button>
    </span>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { IconRepeat, IconRotate } from '@tabler/icons-vue'
import {
  createEmbeddedPlayer,
  isFatalPlayerError,
  PLAYER_READY_TIMEOUT_MS,
  PLAYER_STATE,
  RELAY_URL,
  type EmbeddedPlayerHandle,
  type PlayerEvent,
} from '../../lib/review/embedded-player'

const props = defineProps<{
  videoId: string
  /** Where in the video the saved phrase starts. */
  startSeconds: number
}>()

const emit = defineEmits<{
  /** Playback is impossible — the card must render text only (AC-18). */
  unavailable: [reason: string]
}>()

const relayUrl = RELAY_URL
const frameRef = ref<HTMLIFrameElement | null>(null)
const playing = ref(false)
const looping = ref(false)

let player: EmbeddedPlayerHandle | null = null
let readyTimer: ReturnType<typeof setTimeout> | undefined
let sawReady = false

function giveUp(reason: string) {
  if (readyTimer) clearTimeout(readyTimer)
  readyTimer = undefined
  emit('unavailable', reason)
}

function onEvent(event: PlayerEvent) {
  if (event.type === 'relay-ready') {
    player?.load(props.videoId, props.startSeconds)
    return
  }
  if (event.type === 'ready') {
    sawReady = true
    if (readyTimer) clearTimeout(readyTimer)
    readyTimer = undefined
    return
  }
  if (event.type === 'error') {
    // A non-fatal code before ready still leaves the timeout to decide; a fatal one is
    // final, and there is nothing to wait for.
    if (isFatalPlayerError(event.code) || !sawReady) giveUp(`player-error-${event.code}`)
    return
  }
  if (event.type === 'state' || event.type === 'progress') {
    playing.value = event.state === PLAYER_STATE.PLAYING
    if (looping.value && event.state === PLAYER_STATE.ENDED) {
      player?.seek(props.startSeconds)
      player?.play()
    }
  }
}

// The relay announces itself, but that message can land before this component is
// listening. Sending `load` on the frame's own load event too closes that race; the
// relay treats a repeated load of the same card as a no-op-ish re-load.
function onFrameLoad() {
  player?.load(props.videoId, props.startSeconds)
}

function replay() {
  player?.seek(props.startSeconds)
  player?.play()
}

function toggleLoop() {
  looping.value = !looping.value
}

onMounted(() => {
  // Offline is decided before anything is attempted: the relay is on the network too,
  // so there is no point spending the timeout on it.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emit('unavailable', 'offline')
    return
  }
  const frame = frameRef.value
  if (!frame) return
  player = createEmbeddedPlayer(frame, onEvent)
  readyTimer = setTimeout(() => {
    if (!sawReady) giveUp('timeout')
  }, PLAYER_READY_TIMEOUT_MS)
})

// Next card, possibly a different video: reuse the same relay frame rather than
// remounting it — that is what makes a session across videos free of navigation (AC-93).
watch(
  () => [props.videoId, props.startSeconds] as const,
  () => {
    playing.value = false
    looping.value = false
    player?.load(props.videoId, props.startSeconds)
  },
)

onBeforeUnmount(() => {
  if (readyTimer) clearTimeout(readyTimer)
  // Stop first, then drop the listener — otherwise the sheet can close with audio
  // still playing inside a detached frame.
  player?.stop()
  player?.destroy()
  player = null
})
</script>

<style module>
.media {
  position: relative;
  height: 118px;
  background: #000;
  border-radius: 15px 15px 0 0;
  overflow: hidden;
}
.frame {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
.chip {
  position: absolute;
  top: 8px;
  left: 8px;
  display: flex;
  align-items: center;
  gap: 5px;
  background: rgba(0, 0, 0, 0.5);
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 10px;
  color: #fff;
  pointer-events: none;
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #4ade80;
}
.controls {
  position: absolute;
  bottom: 8px;
  right: 8px;
  display: inline-flex;
  gap: 2px;
  background: rgba(0, 0, 0, 0.5);
  border-radius: 999px;
  padding: 3px 5px;
}
.ctl {
  display: flex;
  align-items: center;
  background: none;
  border: 0;
  cursor: pointer;
  color: #fff;
  padding: 2px 4px;
}
.ctlOn {
  color: #3ea6ff;
}
</style>
