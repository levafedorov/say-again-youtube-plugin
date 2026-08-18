<template>
  <!-- Redesign capture popup — PRESENTATIONAL ONLY. The phrase-capture popup that
       appears over the subtitle on selection. Visual targets:
       docs/mvp/dd/minimal-design-capture.html (states) +
       minimal-design-capture-no-language.html (the no-language variant). Meant to be
       placed inside a position: relative player container; it centres itself just
       above the subtitle line. The pill is BLUE-TINTED (border + fill) to signal it
       acts on the piece you picked (vs the white control-bar pill for whole lines).
       Driven by props; emits the actions. Icons: @tabler/icons-vue. -->
  <div :class="$style.popup" role="dialog" aria-label="Saved phrase">
    <!-- Story 8.3 (FR30, AC-78): with per-word timings the phrase renders as word
         spans so the word being spoken during Play again / Loop wears the same
         warm-sand karaoke pill as the strip (a speak-along cue). A REAL space text
         node follows each span (same discipline as SubtitleReel) so copied text
         keeps its spaces. Without timings — the plain phrase, exactly as before. -->
    <p v-if="words && words.length" :class="[$style.phrase, $style.clamp3]"><template
      v-for="(w, wi) in words"
      :key="wi"
    ><span :class="[$style.kw, wi === karaokeIndex && $style.kwOn]">{{ w }}</span>{{ ' ' }}</template></p>
    <p v-else :class="[$style.phrase, $style.clamp3]">{{ phrase }}</p>

    <!-- Translation region — spinner → text, OR the no-language chip. -->
    <p v-if="translationState === 'loading'" :class="[$style.ptr, $style.pending]">
      <IconLoader2 :size="12" :class="$style.spin" /><span>Translating…</span>
    </p>
    <p v-else-if="translationState === 'translated'" :class="[$style.ptr, $style.clamp3]">
      {{ translation }}
    </p>
    <!-- Translation failed (offline / backend 503). Quiet, non-blocking — Save still
         works and stores the card with translation_status 'pending' (parity with the
         MVP PhraseCard's "Translation unavailable"). -->
    <p v-else-if="translationState === 'error'" :class="[$style.ptr, $style.pending]">
      <IconAlertTriangle :size="12" :class="$style.errIcon" /><span>Translation unavailable</span>
    </p>
    <div
      v-else
      :class="$style.langchip"
      role="button"
      @click="emit('chooseLanguage')"
    >
      <IconLanguage :size="13" />Choose language<IconChevronRight :size="12" />
    </div>

    <!-- Actions: the blue-tinted pill + a muted close. -->
    <!-- AC-71: the styled `.tip` is the instant on-hover label; the native `title`
         (same text) is kept as the accessibility baseline. -->
    <div :class="$style.actions">
      <span :class="$style.pill">
        <!-- Play again / Loop need per-word timing to be meaningful; hidden for manual /
             whole-block captions (only Save is offered there). -->
        <button
          v-if="preciseTiming"
          :class="$style.ib"
          aria-label="Play again"
          title="Play again"
          @click="emit('playAgain')"
        >
          <IconRotate :size="16" /><span :class="$style.tip">Play again</span>
        </button>
        <button
          v-if="preciseTiming"
          :class="[$style.ib, looping && $style.ibActive]"
          aria-label="Loop"
          title="Loop"
          @click="emit('loop')"
        >
          <IconRepeat :size="16" /><span :class="$style.tip">Loop</span>
        </button>
        <button
          :class="[$style.ib, saved && $style.ibSaved, limit && $style.ibDisabled]"
          :aria-label="saved ? 'Saved' : limit ? 'Limit reached' : 'Save'"
          :title="saved ? 'Saved' : limit ? 'Limit reached' : 'Save'"
          :disabled="limit"
          @click="onSave"
        >
          <IconCircleCheck v-if="saved" :size="16" /><IconBookmark v-else :size="16" /><span :class="$style.tip">{{
            saved ? 'Saved' : limit ? 'Limit reached' : 'Save'
          }}</span>
        </button>
      </span>
      <span :class="$style.spacer" />
      <button :class="[$style.ib, $style.ibMut]" aria-label="Close" title="Close (Esc)" @click="emit('close')">
        <IconX :size="15" /><span :class="$style.tip">Close (Esc)</span>
      </button>
    </div>

    <!-- EXP-01 (AI shadowing): the same repeat-out-loud control the strip panel uses,
         on the phrase the viewer picked. `showTarget` is off because the phrase is
         already printed at the top of this card, and `showListen` is off because the
         card has its own Play again. This is the one place the card is not purely
         presentational — the control owns its microphone rather than threading half a
         dozen props and events through the parent for an experiment that may be
         deleted next week. -->
    <div :class="$style.shadowRow">
      <ShadowingControls
        :line="phrase"
        :track-lang="trackLang"
        surface="capture_card"
        :show-listen="false"
        :show-target="false"
      />
    </div>

    <!-- Limit row (mockup: Save dimmed + a quiet Go Pro; play/loop still work). -->
    <div v-if="limit" :class="$style.limitRow">
      <IconBookmarkOff :size="14" :class="$style.limitIcon" />
      <span :class="$style.limitText">You've saved {{ limitCount }} cards</span>
      <span :class="$style.spacer" />
      <button :class="$style.goPro" @click="emit('goPro')">
        <IconRocket :size="13" />Go Pro
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  IconLoader2,
  IconLanguage,
  IconChevronRight,
  IconRotate,
  IconRepeat,
  IconBookmark,
  IconCircleCheck,
  IconBookmarkOff,
  IconX,
  IconRocket,
  IconAlertTriangle,
} from '@tabler/icons-vue'

import ShadowingControls from './ShadowingControls.vue'

export type CaptureTranslationState = 'loading' | 'translated' | 'no-language' | 'error'

const props = withDefaults(
  defineProps<{
    phrase: string
    translationState: CaptureTranslationState
    /** Shown when translationState === 'translated'. */
    translation?: string | null
    /** Limit reached — Save is dimmed and a quiet Go Pro line appears. */
    limit?: boolean
    limitCount?: number
    /** True while the Loop is running — the Loop icon goes accent-blue. */
    looping?: boolean
    /** True once the phrase is saved — Save turns into a green check (card stays open). */
    saved?: boolean
    /** EXP-01: the subtitle track's language code, so the microphone listens for the
     *  language the phrase is actually in. */
    trackLang?: string
    /** Per-word timing available (ASR). When false (manual / whole-block captions) the
     *  phrase has no precise sub-timing, so Play again / Loop are hidden — only Save. */
    preciseTiming?: boolean
    /** Story 8.3: the phrase split into display words, when a per-word karaoke
     *  timeline exists for it. Null/empty → the plain phrase is rendered. */
    words?: string[] | null
    /** Index into `words` of the word being spoken during fragment playback; −1 = no
     *  highlight (not playing / no timings). */
    karaokeIndex?: number
  }>(),
  {
    translation: null,
    limit: false,
    limitCount: 100,
    looping: false,
    saved: false,
    preciseTiming: true,
    words: null,
    karaokeIndex: -1,
  },
)

const emit = defineEmits<{
  playAgain: []
  loop: []
  save: []
  close: []
  chooseLanguage: []
  goPro: []
}>()

function onSave() {
  // Guard `saved` too: after a save the card stays open showing the green check, so a
  // second click must not pile up a duplicate.
  if (!props.limit && !props.saved) emit('save')
}
</script>

<style module>
.popup {
  --accent: #3ea6ff;

  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: 100px;
  background: rgba(12, 12, 14, 0.95);
  border-radius: 10px;
  padding: 10px 11px;
  max-width: 330px;
  z-index: 5;
  /* Teleported into a pointer-events:none player overlay host, so re-enable pointer
     events on the popup itself to stay interactive (buttons, outside-click scoping). */
  pointer-events: auto;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.phrase {
  margin: 0;
  font-size: 14px;
  color: #fff;
  line-height: 1.4;
}

.ptr {
  margin: 6px 0 0;
  font-size: 12px;
  color: #9aa;
  line-height: 1.4;
}

.pending {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.spin {
  color: #9aa;
  margin-top: 2px;
  animation: spin 0.9s linear infinite;
}

.errIcon {
  color: #e0a030;
  margin-top: 2px;
  flex-shrink: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.clamp3 {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Story 8.3: in-card karaoke word pills — same warm-sand language as the strip
   (SubtitleReel .kw/.on, UX-DR-11), scaled down a notch for the compact card. */
.kw {
  display: inline-block;
  padding: 0 0.14em;
  border-radius: 5px;
  transition: all 0.18s ease;
}

.kwOn {
  background: #ecc79c;
  color: #4a2e0f;
  transform: scale(1.08);
}

/* No-language chip — a quiet inline ask where the translation would be. */
.langchip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: rgba(62, 166, 255, 0.14);
  border: 0.5px solid var(--accent);
  color: #8cc8ff;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  margin-top: 6px;
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 9px;
  padding-top: 9px;
  border-top: 0.5px solid rgba(255, 255, 255, 0.12);
}

.spacer {
  flex: 1;
}

/* Blue-tinted pill (ties the popup to the highlighted selection). */
.pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 1.5px solid var(--accent);
  background: rgba(62, 166, 255, 0.14);
  border-radius: 999px;
  padding: 2px 4px;
}

.ib {
  all: unset;
  position: relative;
  cursor: pointer;
  color: #fff;
  display: flex;
  align-items: center;
  padding: 4px 7px;
  border-radius: 999px;
  transition: background 0.12s;
}

.ib:hover {
  background: rgba(255, 255, 255, 0.14);
}

/* Loop running → accent-blue icon (same signal as the strip pill's back-to-now blue). */
.ibActive {
  color: var(--accent);
}

/* Saved → the Save icon becomes a green check (the card stays open, redesign fix). */
.ibSaved {
  color: #3fb950;
}
.ibSaved:hover {
  background: transparent;
}

.ibMut {
  color: #7a7f86;
  padding: 4px;
}

.ibDisabled {
  color: #4f4f4f;
  cursor: default;
}

.ibDisabled:hover {
  background: transparent;
}

/* Instant hover label (UX risk 2.1) — styled tooltip below the button. */
.tip {
  position: absolute;
  top: calc(100% + 7px);
  left: 50%;
  transform: translateX(-50%);
  background: rgba(20, 20, 22, 0.96);
  color: #fff;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 6px;
  white-space: nowrap;
  height: fit-content; /* cap height to content (never stretch in the player host) */
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  z-index: 9;
}

.ib:hover .tip {
  opacity: 1;
}

/* EXP-01: separated from the action pill the same way the limit row is, so the card
   reads as "the phrase, what to do with it, and — below the line — say it yourself". */
.shadowRow {
  margin-top: 9px;
  padding-top: 9px;
  border-top: 0.5px solid rgba(255, 255, 255, 0.1);
}

.limitRow {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 9px;
  padding-top: 9px;
  border-top: 0.5px solid rgba(255, 255, 255, 0.1);
}

.limitIcon {
  color: #e0a030;
  flex-shrink: 0;
}

.limitText {
  font-size: 11px;
  color: #e0c48a;
}

.goPro {
  all: unset;
  cursor: pointer;
  font-size: 11px;
  color: #8cc8ff;
  display: flex;
  align-items: center;
  gap: 4px;
}
</style>
