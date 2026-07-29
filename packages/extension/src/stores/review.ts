import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { DEFAULT_SESSION_SIZE, scheduler, toSrsState, type Rating } from '@say-again/shared'
import type { StoredCard } from '../lib/storage/card'
import { recordReview } from '../lib/review/record-review'
import { dueCards, nextDueAt, sessionSizeBounds, takeSession } from '../lib/review/review-queue'
import { warmForReview } from '../lib/warm-backend'

export type ReviewPhase = 'closed' | 'start' | 'caughtUp' | 'card' | 'summary'

/**
 * A card may be sent back by "Again" at most this many times within one session.
 * Without a cap a card the learner keeps failing would make the session unendable.
 */
export const MAX_AGAIN_REPEATS = 3

const emptyTally = (): Record<Rating, number> => ({ again: 0, hard: 0, good: 0, easy: 0 })

/**
 * The review session (SRS §4.17). Deliberately EPHEMERAL — nothing here is persisted
 * (dd.md §4.4): a reload aborts the session, and every rating already given is already
 * durable on the cards themselves (DD-26), so there is no half-session state to restore.
 *
 * Session size counts DISTINCT cards. A card returned by "Again" is shown again but does
 * not make the session longer — otherwise "10 cards" would silently become 13.
 */
export const useReviewStore = defineStore('review', () => {
  const phase = ref<ReviewPhase>('closed')
  /** The cards still to answer, in order. Frozen at Start; "Again" re-appends. */
  const queue = ref<StoredCard[]>([])
  const revealed = ref(false)
  const tally = ref<Record<Rating, number>>(emptyTally())
  const sessionSize = ref(DEFAULT_SESSION_SIZE)
  const dueCount = ref(0)
  const nextDue = ref<string | null>(null)
  /** Distinct cards this session set out to review — the N in "n / N". */
  const sessionTotal = ref(0)
  /** Distinct cards finished (a card sent back by "Again" is not finished yet). */
  const doneIds = ref<string[]>([])
  const againCounts = ref<Record<string, number>>({})

  const open = computed(() => phase.value !== 'closed')
  const currentCard = computed<StoredCard | null>(() => queue.value[0] ?? null)
  const completed = computed(() => doneIds.value.length)
  /** 1-based position of the card being answered. */
  const position = computed(() => Math.min(completed.value + 1, Math.max(sessionTotal.value, 1)))
  const reviewedCount = computed(() => completed.value)
  const maxSize = computed(() => Math.max(1, dueCount.value))

  /** Intervals (minutes) the four buttons will produce for the current card (DD-25). */
  const previews = computed<Record<Rating, number> | null>(() => {
    const card = currentCard.value
    if (!card) return null
    return scheduler.preview(toSrsState(card), new Date())
  })

  /**
   * Open the review surface over the given card list. Zero due goes straight to the
   * "all caught up" state — an empty session can never be started (AC-91).
   */
  function openReview(cards: StoredCard[], now: Date = new Date()) {
    const due = dueCards(cards, now)
    dueCount.value = due.length
    nextDue.value = nextDueAt(cards, now)
    if (due.length === 0) {
      phase.value = 'caughtUp'
      return
    }
    sessionSize.value = sessionSizeBounds(due.length, DEFAULT_SESSION_SIZE).initial
    phase.value = 'start'
    // The start screen is the only free time the review flow has (DW-67): the seconds the
    // learner spends choosing a session size are seconds the backend can spend booting, so
    // the first card meets a warm relay instead of paying a cold start out of its 6 s
    // readiness budget and silently losing its audio. Fire-and-forget by contract — it
    // returns nothing, it cannot be awaited, and it cannot fail the session. Deliberately
    // NOT on the caughtUp path above: that branch never renders a card, so warming there
    // would spend a request on a session that will not happen. A no-op if the subtitle
    // strip already woke this origin moments ago (DW-68) — see lib/warm-backend.ts.
    warmForReview()
  }

  function setSize(next: number) {
    const { min, max } = sessionSizeBounds(dueCount.value, next)
    sessionSize.value = Math.max(min, Math.min(max, Math.floor(next) || min))
  }

  function start(cards: StoredCard[], now: Date = new Date()) {
    const due = dueCards(cards, now)
    if (due.length === 0) {
      phase.value = 'caughtUp'
      return
    }
    queue.value = takeSession(due, sessionSize.value)
    sessionTotal.value = queue.value.length
    doneIds.value = []
    againCounts.value = {}
    revealed.value = false
    tally.value = emptyTally()
    phase.value = 'card'
  }

  function reveal() {
    revealed.value = true
  }

  /**
   * Apply a rating. The schedule is written to the card FIRST (recordReview → local
   * write, then the outbox), then the session advances. "Again" puts the card at the
   * back of the remaining queue so it returns before the session ends (AC-17).
   */
  async function rate(rating: Rating, now: Date = new Date()) {
    const card = currentCard.value
    if (!card || phase.value !== 'card') return

    const nextState = await recordReview(card, rating, now)
    tally.value = { ...tally.value, [rating]: tally.value[rating] + 1 }

    // Keep the in-session copy in step, so a card shown again previews from its new state.
    const updated: StoredCard = {
      ...card,
      srs_due_at: nextState.due_at,
      srs_interval_days: nextState.interval_days,
      srs_ease: nextState.ease,
      srs_reps: nextState.reps,
      srs_reviewed_at: nextState.reviewed_at,
    }

    const seen = againCounts.value[card.id] ?? 0
    const sendBack = rating === 'again' && seen < MAX_AGAIN_REPEATS
    const rest = queue.value.slice(1)

    if (sendBack) {
      againCounts.value = { ...againCounts.value, [card.id]: seen + 1 }
      queue.value = [...rest, updated]
    } else {
      queue.value = rest
      doneIds.value = [...doneIds.value, card.id]
    }

    revealed.value = false
    if (queue.value.length === 0) phase.value = 'summary'
  }

  /** Abort: the session ends and every rating already given stays (AC-96). */
  function abort() {
    phase.value = 'closed'
    queue.value = []
    revealed.value = false
  }

  function close() {
    abort()
    tally.value = emptyTally()
    doneIds.value = []
    sessionTotal.value = 0
  }

  return {
    phase,
    queue,
    revealed,
    tally,
    sessionSize,
    dueCount,
    nextDue,
    sessionTotal,
    open,
    currentCard,
    completed,
    position,
    reviewedCount,
    maxSize,
    previews,
    openReview,
    setSize,
    start,
    reveal,
    rate,
    abort,
    close,
  }
})
