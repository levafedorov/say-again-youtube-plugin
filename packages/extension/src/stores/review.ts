import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_SESSION_SIZE,
  scheduler,
  toSrsState,
  withSrsDefaults,
  type Rating,
} from '@say-again/shared'
import type { StoredCard } from '../lib/storage/card'
import { recordReview } from '../lib/review/record-review'
import { dueCards, nextDueAt, sessionSizeBounds, takeSession } from '../lib/review/review-queue'
import { warmForReview } from '../lib/warm-backend'
import { track } from '../lib/analytics/track'

export type ReviewPhase = 'closed' | 'start' | 'caughtUp' | 'card' | 'summary'

/**
 * A card may be sent back by "Again" at most this many times within one session.
 * Without a cap a card the learner keeps failing would make the session unendable.
 */
export const MAX_AGAIN_REPEATS = 3

const emptyTally = (): Record<Rating, number> => ({ again: 0, hard: 0, good: 0, easy: 0 })

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * How many days late the MOST overdue card in the queue is (SRS §4.19, `review_session_started`). `dueCards` returns
 * oldest-due first, so that is simply the head.
 *
 * WHOLE DAYS, FLOORED — a card twelve hours late is `0`, not `1`. Settled rather than
 * left to the arithmetic, because it decides what the commonest value in the whole
 * dataset is: cards come due on a schedule most people meet within the day, so rounding
 * up would put a floor of `1` under the entire distribution and erase the difference
 * between "came back the same day" and "came back a day late". Also floored at zero, so
 * a card that came due seconds ago reads `0` rather than a negative number.
 */
function daysOverdue(due: StoredCard[], now: Date): number {
  const head = due[0]
  if (!head) return 0
  // Through `withSrsDefaults`, the same reading `dueCards` itself used to select these —
  // a card saved before the review feature existed has no schedule and falls back to its
  // save date, exactly as the queue treats it.
  const dueAt = Date.parse(withSrsDefaults(head).srs_due_at)
  if (!Number.isFinite(dueAt)) return 0
  return Math.max(0, Math.floor((now.getTime() - dueAt) / MS_PER_DAY))
}

// `cards_rated` on both session-end events is DISTINCT CARDS FINISHED, not ratings
// given (SRS §4.19, DD-32). Rating one card `Again` and then `Good` is one
// card and two ratings, so the two readings genuinely diverge and the name had to be
// pinned to one of them.
//
// Ratings given is the reading it is NOT, and the reason is that ratings given is
// already on the wire: it is the sum of the four `tally_*` numbers, which travel on the
// same event. Distinct cards is the number nothing else can supply — `session_size`
// lives on `review_session_started` and these events carry no session identifier, so
// there is no way to join the two per session and recover it afterwards.
//
// The store's own `reviewedCount` is the same quantity under the name the sheet shows
// the learner; this reads `doneIds` directly rather than through it, because a computed
// meant for the UI is not a thing a number in a dataset should depend on.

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
    // SRS §4.19 (`review_session_started`) — the session has ACTUALLY begun: a first card is on screen. Not raised
    // when the start screen merely opened (`openReview` above), and not on either
    // "caught up" branch, which never show a card at all. Placed after the phase flips
    // so the event and the state it describes cannot disagree.
    track('review_session_started', {
      cards_overdue_count: due.length,
      days_overdue: daysOverdue(due, now),
      session_size: sessionTotal.value,
    })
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

    // Where in the session this answer falls, read BEFORE the queue moves — after the
    // mutation below `position` already describes the NEXT card. It is the 1-based
    // number the learner sees in "n / N", so a card sent back by "Again" is answered at
    // the same position twice, which is the truth about what they were looking at.
    const positionInSession = position.value

    const nextState = await recordReview(card, rating, now)
    tally.value = { ...tally.value, [rating]: tally.value[rating] + 1 }

    // SRS §4.19 (`review_card_rated`) — one event per rating, with the FOUR real values. No card id and no
    // phrase: the allowlist has no key for either, and `reps` plus the new interval say
    // everything about how the schedule moved without saying whose card it was.
    track('review_card_rated', {
      rating,
      reps: nextState.reps,
      interval_days_after: nextState.interval_days,
      position_in_session: positionInSession,
    })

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
    if (queue.value.length === 0) {
      phase.value = 'summary'
      // SRS §4.19 (`review_session_completed`) — the session is COMPLETE, raised on the transition into the summary
      // and nowhere else. The breakdown goes out as four FLAT numbers, not a nested
      // `tally` object: an analytics property may only be a string, a number, a boolean
      // or null, so `{ tally: {…} }` would be dropped in full and the four-way split —
      // the only reason this event is interesting — would arrive empty.
      track('review_session_completed', {
        // Distinct cards finished — see the note beside `daysOverdue`. On a completed
        // session this always equals the session's size, and that is exactly why it is
        // worth sending: `session_size` is on a different event with nothing to join on.
        cards_rated: doneIds.value.length,
        tally_again: tally.value.again,
        tally_hard: tally.value.hard,
        tally_good: tally.value.good,
        tally_easy: tally.value.easy,
      })
    }
  }

  /** Abort: the session ends and every rating already given stays (AC-96). */
  function abort() {
    // SRS §4.19 (`review_session_abandoned`) — and the guard is the whole of it. `close()` calls
    // this function, so pressing Done on the summary screen reaches here too; without
    // the check, every completed session would also be counted as abandoned and the two
    // numbers would say nothing. Only a session still on a card was abandoned — 'start'
    // and 'caughtUp' never began one, and 'summary' finished it.
    //
    // What this cannot see is a page reload, which drops the whole store: that shows up
    // as a session started and never ended, with no event at all. Recording it would
    // need the session persisted, which SRS §4.17 deliberately does not do.
    if (phase.value === 'card') {
      // The SAME reading as the completed event above — one name, one meaning, or the
      // two numbers cannot be compared and the pair is worthless. Here it says how far
      // the person got before walking away. Its one blind spot is named rather than
      // hidden: a card answered `Again` and then abandoned was rated but not finished,
      // so somebody who failed three cards and quit reports `0`. Telling those apart
      // wants its own property, not a second meaning for this one.
      track('review_session_abandoned', { cards_rated: doneIds.value.length })
    }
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
