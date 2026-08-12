<template>
  <!-- The media half of a review card (UX-DR-22, DD-27, FR39).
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

    <span v-if="active" :class="$style.chip" data-testid="review-playing-chip">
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
        @click="onReplay"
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
        @click="onLoop"
      >
        <IconRepeat :size="14" />
      </button>
    </span>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { IconRepeat, IconRotate } from '@tabler/icons-vue'
import { resolveLoopEnd } from '../../lib/capture/loop-region'
import { useLoop } from '../../lib/player-ui/use-loop'
import {
  createEmbeddedPlayer,
  createPlayerClock,
  isFatalPlayerError,
  PLAYER_STATE,
  RELAY_URL,
  relayOrigin,
  type EmbeddedPlayerHandle,
  type PlayerEvent,
} from '../../lib/review/embedded-player'
import { PLAYER_READY_TIMEOUT_MS } from '../../lib/tuning'
// Analytics (DD-32). Only the learner's OWN presses are replays here — see the note on
// `armFirstPass` below, which is the card playing itself and is not one (SRS §4.19).
import { track } from '../../lib/analytics/track'

const props = defineProps<{
  videoId: string
  /** Where in the video the saved phrase starts. */
  startSeconds: number
  /**
   * Where the saved phrase ENDS, when per-word timing placed it at capture. Null on cards
   * saved before the field existed and on line-level captions — those fall back to the
   * shared span, which plays the whole caption line rather than just the phrase (T-66).
   */
  endSeconds?: number | null
}>()

const emit = defineEmits<{
  /** Playback is impossible — the card must render text only (AC-18). */
  unavailable: [reason: string]
}>()

const relayUrl = RELAY_URL
const frameRef = useTemplateRef<HTMLIFrameElement>('frameRef')

let player: EmbeddedPlayerHandle | null = null
let readyTimer: ReturnType<typeof setTimeout> | undefined
let sawReady = false

const clock = createPlayerClock()

// The card's moment is a SEGMENT, not "the rest of the video": it plays once and stops,
// exactly like Play again on the capture popup and the deck.
//
// Its end is the phrase's own spoken end, stored on the card at capture — so review plays
// what the learner SAVED, not the caption line it happened to sit in. Cards saved before
// that field existed (and line-level captions, where per-word timing does not exist) have
// no end, and fall back to the same seam every other surface falls back to (T-66).
const segmentEnd = () => {
  const stored = props.endSeconds
  if (typeof stored === 'number' && stored > props.startSeconds) return stored
  return resolveLoopEnd({ cueStartsMs: [], startSec: props.startSeconds })
}

// The embedded player, wearing the narrow interface useLoop expects. Reusing useLoop is
// the point: replay and loop then behave identically to the rest of the app by
// construction, instead of the review card growing a second implementation that drifts.
const { active, looping, replay, toggleLoop, stop } = useLoop({
  getCurrentTime: () => clock.getCurrentTime(),
  getPlaybackRate: () => clock.getPlaybackRate(),
  seekTo: (seconds: number) => {
    if (!player) return false
    clock.reset(seconds)
    clock.setPlaying(true)
    player.seek(seconds)
    player.play()
    return true
  },
  // `return !!player` is the SAME answer the sibling `seekTo` above computes, and it is
  // appended rather than hoisted into an early return on purpose: the clock is set either
  // way today, and reordering these three lines would change behaviour on a card whose
  // player never arrived. useLoop reads neither return value; the boolean exists so the
  // object honestly matches the adapter's typed-failure contract (DD-39, §4.2).
  pause: () => {
    clock.setPlaying(false)
    player?.pause()
    return !!player
  },
  play: () => {
    clock.setPlaying(true)
    player?.play()
    return !!player
  },
})

function giveUp(reason: string) {
  if (readyTimer) clearTimeout(readyTimer)
  readyTimer = undefined
  emit('unavailable', reason)
}

// The watchdog behind the text-only floor: if neither the relay nor the player has said
// anything by the deadline, the card stops waiting and falls back (AC-18). It belongs to
// the CARD, not to the mount — the relay frame is reused across cards (AC-95), so arming
// it only on mount would leave cards 2..N of a session with no safety net against a
// SILENT failure (a lost postMessage, a wedged embed, the network going away mid-session).
// An explicit player error is handled separately, in onEvent.
function armReadyTimeout() {
  if (readyTimer) clearTimeout(readyTimer)
  readyTimer = setTimeout(() => {
    if (!sawReady) giveUp('timeout')
  }, PLAYER_READY_TIMEOUT_MS)
}

function armFirstPass() {
  clock.reset(props.startSeconds)
  // The moment plays ONCE on open, then the video stops and waits for the learner.
  //
  // NO `phrase_replayed` here, deliberately (SRS §4.19). This pass is the card playing
  // itself the instant the player is ready — the learner has pressed nothing. Counting
  // it would add exactly one replay per card shown, so every review session would look
  // as though its cards were replayed at least once and the number would say nothing
  // about whether anybody found a phrase hard enough to hear again.
  replay(props.startSeconds, segmentEnd())
}

function onEvent(event: PlayerEvent) {
  if (event.type === 'relay-ready') {
    player?.load(props.videoId, props.startSeconds)
    return
  }
  if (event.type === 'ready') {
    if (sawReady) return
    sawReady = true
    if (readyTimer) clearTimeout(readyTimer)
    readyTimer = undefined
    armFirstPass()
    return
  }
  if (event.type === 'error') {
    if (isFatalPlayerError(event.code) || !sawReady) giveUp(`player-error-${event.code}`)
    return
  }
  if (event.type === 'state') {
    clock.setPlaying(event.state === PLAYER_STATE.PLAYING)
    return
  }
  if (event.type === 'progress') {
    clock.onProgress(event.time, {
      playing: event.state === undefined ? undefined : event.state === PLAYER_STATE.PLAYING,
      rate: event.rate,
    })
  }
}

// The relay announces itself, but that message can land before this component is
// listening. Sending `load` on the frame's own load event too closes that race.
function onFrameLoad() {
  player?.load(props.videoId, props.startSeconds)
}

function onReplay() {
  // SRS §4.19 (`phrase_replayed`) — the learner pressed "play it again" on a review card. Counted only when
  // the embedded player actually started: `replay` returns false when there is nothing
  // to seek, and the card is about to drop to text only.
  if (replay(props.startSeconds, segmentEnd())) track('phrase_replayed', { surface: 'review_card' })
}

function onLoop() {
  toggleLoop(props.startSeconds, segmentEnd())
  // SRS §4.19 (`phrase_replayed`) — only the press that STARTS the loop; the second press stops it.
  if (looping.value) track('phrase_replayed', { surface: 'review_card' })
}

onMounted(() => {
  // Offline is decided before anything is attempted: the relay is on the network too,
  // so there is no point spending the timeout on it.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emit('unavailable', 'offline')
    return
  }
  // A build whose relay URL does not parse leaves no origin to trust incoming messages
  // from and none to address commands to. Talking to whatever answers is not an option
  // inside youtube.com, so the card refuses the player outright rather than half-wiring
  // it — and the learner still gets the card, text only (AC-18, DD-27).
  if (!relayOrigin()) {
    emit('unavailable', 'relay-misconfigured')
    return
  }
  const frame = frameRef.value
  if (!frame) return
  player = createEmbeddedPlayer(frame, onEvent)
  armReadyTimeout()
})

// Next card, possibly a different video: reuse the same relay frame rather than
// remounting it — that is what makes a session across videos free of navigation (AC-95).
watch(
  () => [props.videoId, props.startSeconds, props.endSeconds] as const,
  () => {
    stop()
    sawReady = false
    // The new card starts its own wait — see armReadyTimeout.
    armReadyTimeout()
    clock.reset(props.startSeconds)
    clock.setPlaying(false)
    player?.load(props.videoId, props.startSeconds)
    // `load` autoplays and the relay reports ready again for the new video, which is what
    // re-arms the play-once-then-pause pass (see onEvent).
  },
)

onBeforeUnmount(() => {
  if (readyTimer) clearTimeout(readyTimer)
  stop()
  // Stop the player first, then drop the listener — otherwise the sheet can close with
  // audio still playing inside a detached frame.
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
