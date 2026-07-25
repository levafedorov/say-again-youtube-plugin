<template>
  <!-- Review session sheet — PRESENTATIONAL ONLY (same contract as CardsPanel):
       driven by props, speaks through typed emits, no store reads and no storage.
       Visual target: docs/mvp/dd/minimal-design-review.html; UX-DR-21 / UX-DR-22.
       Rendered INSIDE the cards-panel bounds by the host app (AC-91) — never a
       full-page surface. Colors come from the shared --sa-* tokens so it follows
       YouTube's theme exactly like the panel it sits in (DD-18). -->
  <div :class="$style.scrim" role="dialog" aria-modal="true" :aria-label="ariaLabel">
    <!-- ---------- all caught up (AC-91) ---------- -->
    <div v-if="phase === 'caughtUp'" :class="[$style.sheet, $style.pad]">
      <div :class="[$style.badge, $style.badgeQuiet]"><IconBrain :size="24" /></div>
      <p :class="$style.h">All caught up</p>
      <p :class="$style.sub">{{ caughtUpLine }}</p>
      <button type="button" :class="[$style.primary, $style.secondary]" @click="emit('close')">Close</button>
    </div>

    <!-- ---------- start (AC-41) ---------- -->
    <div v-else-if="phase === 'start'" :class="[$style.sheet, $style.pad]">
      <div :class="$style.headRow">
        <IconBrain :size="18" :class="$style.accentIcon" />
        <span :class="$style.headTitle">Review</span>
        <span :class="$style.spacer" />
        <button type="button" :class="$style.iconBtn" aria-label="Close review" @click="emit('close')">
          <IconX :size="17" />
        </button>
      </div>
      <p :class="$style.due">{{ dueCount }} {{ dueCount === 1 ? 'card is' : 'cards are' }} due.</p>
      <p :class="$style.label">How many to review?</p>
      <div :class="$style.stepper">
        <button
          type="button"
          :class="$style.step"
          aria-label="Fewer cards"
          :disabled="sessionSize <= 1"
          @click="emit('setSize', sessionSize - 1)"
        >
          −
        </button>
        <span :class="$style.stepValue" data-testid="review-session-size">{{ sessionSize }}</span>
        <button
          type="button"
          :class="$style.step"
          aria-label="More cards"
          :disabled="sessionSize >= maxSize"
          @click="emit('setSize', sessionSize + 1)"
        >
          +
        </button>
      </div>
      <button type="button" :class="$style.primary" data-testid="review-start" @click="emit('start')">
        <IconPlayerPlay :size="15" />
        Start
      </button>
    </div>

    <!-- ---------- the card (AC-92) ---------- -->
    <div v-else-if="phase === 'card'" :class="$style.sessionWrap">
      <div :class="$style.progressRow">
        <div :class="$style.track"><div :class="$style.fill" :style="{ width: progressPercent + '%' }" /></div>
        <span :class="$style.counter" data-testid="review-progress">{{ position }} / {{ total }}</span>
        <button
          type="button"
          :class="$style.iconBtn"
          aria-label="End session"
          title="End session — ratings you already gave are kept"
          data-testid="review-abort"
          @click="emit('abort')"
        >
          <IconX :size="16" />
        </button>
      </div>

      <div :class="$style.card">
        <!-- Media half. The host fills this slot with the embedded player (story 12.4);
             with nothing in it the card is the text-only floor (AC-18, UX-DR-22). -->
        <div :class="$style.media">
          <!-- The host fills this slot with the embedded player (story 12.4). It is
               gated on an explicit prop rather than on slot presence, because a slot
               that renders nothing still counts as "provided" — and the text-only floor
               must be certain, not incidental (AC-18, UX-DR-22). -->
          <slot v-if="mediaAvailable" name="media" />
          <p v-else :class="$style.noPlayer" data-testid="review-no-player">
            <IconVideoOff :size="13" /> Video unavailable — text only
          </p>
        </div>

        <!-- Interaction half -->
        <div v-if="!revealed" :class="$style.listen">
          <p :class="$style.listenHint">Listen and try to understand it</p>
          <button type="button" :class="$style.primary" data-testid="review-reveal" @click="emit('reveal')">
            <IconEye :size="16" />
            Show answer
          </button>
        </div>
        <div v-else :class="$style.answer">
          <p :class="$style.phrase" data-testid="review-phrase">{{ card?.phrase_text }}</p>
          <p v-if="card?.translation" :class="$style.translation">{{ card.translation }}</p>
          <p :class="$style.meta"><IconVideo :size="10" /> {{ card?.video_title }} · {{ timestampLabel }}</p>
          <div :class="$style.ratings">
            <button
              v-for="r in RATINGS"
              :key="r"
              type="button"
              :class="$style.rbtn"
              :style="{ '--rc': RATING_COLORS[r] }"
              :data-testid="`review-rate-${r}`"
              @click="emit('rate', r)"
            >
              <span :class="$style.rl">{{ RATING_LABELS[r] }}</span>
              <span :class="$style.ri">{{ intervalLabel(r) }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ---------- summary (AC-43) ---------- -->
    <div v-else :class="[$style.sheet, $style.pad]" data-testid="review-summary">
      <div :class="[$style.badge, $style.badgeOk]"><IconCircleCheck :size="24" /></div>
      <p :class="$style.h">Nice work!</p>
      <p :class="$style.sub">
        You reviewed {{ reviewedCount }} {{ reviewedCount === 1 ? 'card' : 'cards' }}.
      </p>
      <div :class="$style.breakdown">
        <div v-for="r in RATINGS" :key="r" :class="$style.tile">
          <div :class="$style.tileNum" :style="{ color: RATING_COLORS[r] }" :data-testid="`review-tally-${r}`">
            {{ tally[r] }}
          </div>
          {{ RATING_LABELS[r] }}
        </div>
      </div>
      <button type="button" :class="$style.primary" data-testid="review-done" @click="emit('close')">Done</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  IconBrain,
  IconCircleCheck,
  IconEye,
  IconPlayerPlay,
  IconVideo,
  IconVideoOff,
  IconX,
} from '@tabler/icons-vue'
import { RATINGS, type Rating } from '@say-again/shared'

/** Only the fields the sheet displays — keeps the component off the storage types. */
export interface ReviewSheetCard {
  id: string
  phrase_text: string
  translation: string | null
  video_id: string
  video_title: string
  timestamp_seconds: number
  /** Spoken end of the phrase, when it was known at capture; null otherwise (T-66). */
  phrase_end_seconds: number | null
}

export type ReviewSheetPhase = 'start' | 'caughtUp' | 'card' | 'summary'

// Anki's canonical rating colors, muted to a 2 px top rule (UX-DR-11 / UX-DR-21).
const RATING_COLORS: Record<Rating, string> = {
  again: '#e05a5a',
  hard: '#e0a030',
  good: '#4caf7d',
  easy: '#3ea6ff',
}
const RATING_LABELS: Record<Rating, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
}

const props = withDefaults(
  defineProps<{
    phase: ReviewSheetPhase
    dueCount?: number
    /** ISO time the next card returns — drives the "all caught up" copy. */
    nextDueAt?: string | null
    sessionSize?: number
    maxSize?: number
    position?: number
    total?: number
    revealed?: boolean
    card?: ReviewSheetCard | null
    /** Minutes until each rating's next due moment, straight from scheduler.preview(). */
    previews?: Record<Rating, number> | null
    tally?: Record<Rating, number>
    reviewedCount?: number
    /** Whether the media slot can play this card — false renders the text-only floor. */
    mediaAvailable?: boolean
  }>(),
  {
    dueCount: 0,
    nextDueAt: null,
    sessionSize: 1,
    maxSize: 1,
    position: 1,
    total: 1,
    revealed: false,
    card: null,
    previews: null,
    tally: () => ({ again: 0, hard: 0, good: 0, easy: 0 }),
    reviewedCount: 0,
    mediaAvailable: false,
  },
)

const emit = defineEmits<{
  setSize: [size: number]
  start: []
  reveal: []
  rate: [rating: Rating]
  abort: []
  close: []
}>()

const ariaLabel = computed(() => (props.phase === 'card' ? 'Review card' : 'Review'))

// Progress counts FINISHED cards, so the bar starts empty on the first card.
const progressPercent = computed(() =>
  props.total > 0 ? Math.round(((props.position - 1) / props.total) * 100) : 0,
)

const timestampLabel = computed(() => {
  const total = Math.max(0, Math.floor(props.card?.timestamp_seconds ?? 0))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
})

const caughtUpLine = computed(() => {
  if (!props.nextDueAt) return 'Nothing is due right now.'
  const minutes = Math.round((new Date(props.nextDueAt).getTime() - Date.now()) / 60_000)
  if (minutes <= 1) return 'Nothing is due right now. The next card is back in a moment.'
  return `Nothing is due right now. The next card is back in ${humanize(minutes)}.`
})

/** Short, human durations — the same vocabulary as the rating captions. */
function humanize(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  const days = Math.round(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

/** "<1m" / "8m" / "1d" / "4d" — a caption, never a second implementation of the rules. */
function intervalLabel(rating: Rating): string {
  const minutes = props.previews?.[rating]
  if (minutes === undefined || minutes === null) return ''
  // A single minute reads as "<1m", matching the mockup: the point is "right away",
  // not a number the learner should plan around.
  if (minutes <= 1) return '<1m'
  if (minutes < 60) return `${Math.round(minutes)}m`
  const hours = minutes / 60
  if (hours < 24) return `${Math.round(hours)}h`
  const days = minutes / 1440
  if (days < 31) return `${Math.round(days)}d`
  return `${Math.round(days / 30)}mo`
}
</script>

<style module>
.scrim {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  background: rgba(0, 0, 0, 0.55);
  box-sizing: border-box;
}

.sheet,
.sessionWrap {
  width: 290px;
  max-width: 100%;
}

.sheet {
  background: var(--sa-menu-bg);
  border: 0.5px solid var(--sa-border);
  border-radius: 14px;
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.55);
}

.pad {
  padding: 18px;
  text-align: center;
}

.headRow {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  text-align: left;
}
.headTitle {
  font-size: 15px;
  font-weight: 500;
  color: var(--sa-text-strong);
}
.accentIcon {
  color: var(--sa-accent);
}
.spacer {
  flex: 1;
}
.iconBtn {
  display: flex;
  align-items: center;
  background: none;
  border: 0;
  padding: 2px;
  cursor: pointer;
  color: var(--sa-icon);
}
.iconBtn:hover {
  color: var(--sa-icon-hover);
}

.due {
  margin: 0 0 16px;
  font-size: 13px;
  color: var(--sa-text-2);
  text-align: left;
}
.label {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--sa-muted);
  text-align: left;
}

.stepper {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.step {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 0;
  background: var(--sa-card-hover);
  color: var(--sa-text-strong);
  font-size: 16px;
  cursor: pointer;
}
.step:disabled {
  opacity: 0.4;
  cursor: default;
}
.stepValue {
  font-size: 22px;
  font-weight: 500;
  color: var(--sa-text-strong);
  min-width: 34px;
  text-align: center;
}

.primary {
  width: 100%;
  border: 0;
  cursor: pointer;
  background: var(--sa-accent);
  color: #fff;
  border-radius: 10px;
  padding: 11px;
  font-size: 14px;
  font-weight: 500;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}
.secondary {
  background: var(--sa-card-hover);
  color: var(--sa-text-strong);
}

.badge {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 12px;
}
.badgeOk {
  background: rgba(76, 175, 125, 0.12);
  border: 1px solid #2f6b4f;
  color: #4caf7d;
}
.badgeQuiet {
  background: var(--sa-row-hover);
  border: 1px solid var(--sa-border);
  color: var(--sa-empty-icon);
}
.h {
  margin: 0 0 4px;
  font-size: 17px;
  font-weight: 500;
  color: var(--sa-text-strong);
}
.sub {
  margin: 0 0 16px;
  font-size: 13px;
  color: var(--sa-text-2);
}

.progressRow {
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.track {
  flex: 1;
  height: 3px;
  background: rgba(255, 255, 255, 0.18);
  border-radius: 2px;
}
.fill {
  height: 100%;
  background: var(--sa-accent);
  border-radius: 2px;
  transition: width 0.2s;
}
.counter {
  font-size: 11px;
  color: var(--sa-text-2);
}

.card {
  background: var(--sa-bg);
  border: 1px solid var(--sa-border);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.55);
}
.media {
  position: relative;
}
.noPlayer {
  margin: 0;
  padding: 14px 14px 0;
  font-size: 11px;
  color: var(--sa-meta);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}

.listen {
  padding: 16px 14px;
  text-align: center;
}
.listenHint {
  margin: 0 0 14px;
  font-size: 12px;
  color: var(--sa-muted);
}

.answer {
  padding: 14px;
}
.phrase {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
  color: var(--sa-text-strong);
  text-align: center;
}
.translation {
  margin: 5px 0 0;
  font-size: 13px;
  color: var(--sa-text-2);
  text-align: center;
}
.meta {
  margin: 9px 0 12px;
  font-size: 10px;
  color: var(--sa-meta);
  text-align: center;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.ratings {
  display: flex;
  gap: 6px;
}
.rbtn {
  flex: 1;
  cursor: pointer;
  text-align: center;
  border: 0;
  border-top: 2px solid var(--rc);
  border-radius: 9px;
  padding: 8px 4px;
  background: var(--sa-card-hover);
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.rbtn:hover {
  background: var(--sa-row-hover);
}
.rl {
  font-size: 12px;
  color: var(--sa-text);
}
.ri {
  font-size: 9px;
  color: var(--sa-muted);
}

.breakdown {
  display: flex;
  gap: 6px;
  margin-bottom: 16px;
  font-size: 10px;
}
.tile {
  flex: 1;
  background: var(--sa-card-hover);
  border-radius: 8px;
  padding: 8px 0;
  color: var(--sa-muted);
}
.tileNum {
  font-size: 15px;
  font-weight: 500;
}
</style>
