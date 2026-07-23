<template>
  <!-- Review harness for the redesign: recreates the over-video context so a human
       can watch the LOOK and MOTION. Visual-only spike with fake looped timing. -->
  <div :class="$style.page">
    <h1 :class="$style.h1">SayAgain — subtitle redesign preview</h1>
    <p :class="$style.sub">
      Rolling subtitles you can scroll back to any line, a control-bar pill, and a
      phrase popup with a fake translation and karaoke that loops.
    </p>

    <div :class="$style.bar">
      <button :class="$style.btn" @click="showPopup = true">Select a phrase</button>
      <span :class="$style.spacer" />
      <span :class="$style.hint">Scroll over the subtitles, then tap "back to now"</span>
    </div>

    <div :class="$style.player">
      <!-- Clipped inner layer = the "video". Reel + popup live over it. -->
      <div :class="$style.pclip">
        <div :class="$style.stage" />

        <SubtitleReel
          ref="reelRef"
          :lines="lines"
          :current-index="curLine"
          :current-words="currentWords"
          :karaoke-index="kidx"
          @update:off-live="offLive = $event"
        />

        <transition :name="'sa-popup'">
          <div v-if="showPopup" :class="$style.popupHolder">
            <CapturePopup
              phrase="say things"
              :translation-state="fakeTranslation"
              @close="showPopup = false"
              @save="showPopup = false"
            />
          </div>
        </transition>
      </div>

      <!-- Control bar sits OUTSIDE the clip (like a portaled tooltip), so the pill's
           instant hover-labels can spill below the player edge. -->
      <div :class="$style.controls">
        <div :class="$style.track"><i /></div>
        <div :class="$style.row">
          <IconPlayerPause :size="19" />
          <IconVolume :size="19" />
          <span :class="$style.time">10:48 / 20:27</span>
          <span :class="$style.spacer" />
          <ControlBarPill :off-live="offLive" @back-to-now="onBackToNow" />
          <span :class="$style.deckbtn"><IconCards :size="18" /><span :class="$style.badge">12</span></span>
          <IconSettings :size="19" />
          <IconArrowsMaximize :size="19" />
        </div>
      </div>
    </div>

    <p :class="$style.note">
      The playing line is sharp on black. The other lines fade with opacity but stay
      readable, softly dimming toward the edges. Click a line or scroll to move through
      history; "back to now" returns you to the live line (its arrow turns blue while
      you are scrolled away).
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  IconPlayerPause,
  IconVolume,
  IconCards,
  IconSettings,
  IconArrowsMaximize,
} from '@tabler/icons-vue'
import SubtitleReel from '../../components/redesign/SubtitleReel.vue'
import ControlBarPill from '../../components/redesign/ControlBarPill.vue'
import CapturePopup from '../../components/redesign/CapturePopup.vue'

// Canned transcript ported from docs/mvp/dd/minimal-design-mockup.html.
const lines = [
  'Top film industry agent Ari Emanuel has issued a statement.',
  'He calls on Hollywood to stop working with Mel Gibson.',
  'At a time of escalating tensions in the world,',
  'the entertainment industry can not idly stand by.',
  "Being drunk doesn't make you say things you don't believe.",
  'It makes you say things you already believe.',
  'If this industry looks the other way, it sends a message.',
  'That success excuses everything.',
  'We choose not to send that message.',
]

const reelRef = ref<InstanceType<typeof SubtitleReel> | null>(null)
const offLive = ref(false)
const showPopup = ref(false)
// Canned translation for the visual harness (the real state comes from the
// translation store in the live content script). `as const` narrows `status` to
// the literal the TranslationState union expects.
const fakeTranslation = { status: 'done', text: 'decir' } as const

// Visual-only fake driver: advance the live line and karaoke word on a timer, so
// the preview still demonstrates the LOOK and MOTION of the (now data-driven)
// reel. The real playback clock lives in RollingSubtitles, not here.
const curLine = ref(5)
const kidx = ref(0)
const currentWords = computed(() => lines[curLine.value]?.split(' ') ?? [])

const KARAOKE_STEP_MS = 420
let stepTimer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  stepTimer = setInterval(() => {
    kidx.value++
    if (kidx.value >= currentWords.value.length) {
      kidx.value = 0
      curLine.value = (curLine.value + 1) % lines.length
    }
  }, KARAOKE_STEP_MS)
})

onBeforeUnmount(() => {
  if (stepTimer !== null) clearInterval(stepTimer)
})

function onBackToNow() {
  reelRef.value?.backToNow()
}
</script>

<style module>
.page {
  --bg: #181818;
  --surface: #2b2b2b;
  --panel: #232323;
  --border: #3a3a3a;
  --text: #f0f0ef;
  --text2: #b4b2a9;
  --text3: #888780;
  --accent: #3ea6ff;
  min-height: 100vh;
  box-sizing: border-box;
  padding: 32px 16px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  line-height: 1.6;
}

.page :global(*) {
  box-sizing: border-box;
}

.h1 {
  max-width: 660px;
  margin: 0 auto 4px;
  font-size: 22px;
  font-weight: 500;
}

.sub {
  max-width: 660px;
  margin: 0 auto 22px;
  font-size: 14px;
  color: var(--text2);
}

.bar {
  max-width: 660px;
  margin: 0 auto 12px;
  display: flex;
  gap: 8px;
  align-items: center;
}

.btn {
  font: inherit;
  font-size: 13px;
  background: var(--surface);
  color: var(--text);
  border: 0.5px solid var(--border);
  border-radius: 8px;
  padding: 7px 12px;
  cursor: pointer;
}

.btn:hover {
  background: var(--panel);
}

.hint {
  font-size: 12px;
  color: var(--text3);
}

.spacer {
  flex: 1;
}

.player {
  position: relative;
  max-width: 660px;
  margin: 0 auto 34px;
  border-radius: 12px;
  aspect-ratio: 16 / 9;
}

/* Dashed player edge, matching the mockup: the control bar spills through it. */
.player::before {
  content: '';
  position: absolute;
  inset: 0;
  border: 1.5px dashed rgba(255, 255, 255, 0.3);
  border-radius: 12px;
  pointer-events: none;
  z-index: 2;
}

.pclip {
  position: absolute;
  inset: 0;
  background: #000;
  border-radius: 12px;
  overflow: hidden;
  z-index: 1;
}

/* A flat colour stands in for the video frame. */
.stage {
  position: absolute;
  inset: 0;
  background: #8e2149;
}

.popupHolder {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: 184px;
  z-index: 5;
}

.controls {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 0 12px 8px;
  z-index: 5;
}

.track {
  height: 3px;
  background: rgba(255, 255, 255, 0.28);
  border-radius: 2px;
  margin-bottom: 7px;
}

.track > i {
  display: block;
  width: 53%;
  height: 100%;
  background: #f00;
  border-radius: 2px;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #fff;
}

.time {
  font-size: 11px;
  color: #ddd;
}

.deckbtn {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #fff;
  font-size: 12px;
}

.badge {
  font-size: 12px;
}

.note {
  max-width: 660px;
  margin: 12px auto 0;
  font-size: 13px;
  color: var(--text2);
}

/* Popup enter/leave, echoing the mockup's opacity fade. */
:global(.sa-popup-enter-active),
:global(.sa-popup-leave-active) {
  transition: opacity 0.2s;
}

:global(.sa-popup-enter-from),
:global(.sa-popup-leave-to) {
  opacity: 0;
}
</style>
