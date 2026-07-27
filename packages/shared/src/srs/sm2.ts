// SM-2 with Anki-style learning steps — the MVP scheduler (DD-25, T-62).
//
// Why learning steps and not textbook SM-2: the mockup's captions are
// "<1m / 8m / 1d / 4d", which are learning-step values. Textbook SM-2 jumps a new
// card straight to 1 and then 6 days, which gives the learner no way to say "I did
// not get that at all" and see the card again in the same sitting.
import type { Rating, Scheduler, SrsState } from './types.js'

export const MIN_EASE = 1.3
/**
 * The ease a card starts life at — the textbook SM-2 default, and the value the
 * `srs_ease` column defaults to in the database, so a card created by an old client and
 * one created by the scheduler are scheduled identically.
 */
export const INITIAL_EASE = 2.5
/**
 * The ease ceiling. Deliberately ABOVE `INITIAL_EASE`: while the starting value and the
 * ceiling were the same number, the `EASE_EASY` bonus below could only ever repay ease
 * that an earlier Hard or Again had taken away — a card the learner finds genuinely
 * trivial could never be sped up past the default, which is the whole point of the Easy
 * button (DD-25).
 */
export const MAX_EASE = 3.0
/** A card is never scheduled further out than this, however large the ease grows. */
export const MAX_INTERVAL_DAYS = 365

const MINUTE_DAYS = 1 / 1440

// Learning steps for a card with no successful repetitions yet (new, or just lapsed).
const STEP_AGAIN_DAYS = MINUTE_DAYS // "<1m"
const STEP_HARD_DAYS = 8 * MINUTE_DAYS // "8m"
const STEP_GOOD_DAYS = 1 // "1d"
const STEP_EASY_DAYS = 4 // "4d"

// Ease adjustments once the card has graduated.
const EASE_AGAIN = -0.2
const EASE_HARD = -0.15
const EASE_EASY = +0.15
const HARD_FACTOR = 1.2
const EASY_BONUS = 1.3

const clampEase = (ease: number): number => Math.min(MAX_EASE, Math.max(MIN_EASE, ease))
const clampInterval = (days: number): number => Math.min(MAX_INTERVAL_DAYS, Math.max(MINUTE_DAYS, days))

const addDays = (now: Date, days: number): string =>
  new Date(now.getTime() + days * 86_400_000).toISOString()

/**
 * Has this card left the learning steps? Named and shared rather than computed inline,
 * because BOTH the interval and the repetition counter hang off the answer: when the two
 * decided it separately, a card could end up holding a learning-step interval while its
 * counter already said "graduated", and the next Good would multiply eight minutes by the
 * ease instead of granting the promised day (DD-25).
 */
function isGraduated(state: SrsState): boolean {
  return state.reps >= 1 && state.interval_days > 0
}

/**
 * The interval a rating produces, in days. Split out from `next` so `preview`
 * and `next` can never disagree — the property the unit tests assert.
 */
function intervalFor(state: SrsState, rating: Rating): number {
  if (!isGraduated(state)) {
    if (rating === 'again') return STEP_AGAIN_DAYS
    if (rating === 'hard') return STEP_HARD_DAYS
    if (rating === 'good') return STEP_GOOD_DAYS
    return STEP_EASY_DAYS
  }
  if (rating === 'again') return STEP_AGAIN_DAYS
  if (rating === 'hard') return clampInterval(state.interval_days * HARD_FACTOR)
  if (rating === 'good') return clampInterval(state.interval_days * state.ease)
  return clampInterval(state.interval_days * state.ease * EASY_BONUS)
}

/**
 * The repetition counter after a rating. `again` always sends the card back to the start
 * of the learning steps. `hard` on a card that is STILL in those steps means "I sort of
 * got it, show me again shortly" — it must not count as a repetition, or the card would
 * be marked graduated while sitting on the 8-minute step and would then creep up in
 * minute-sized jumps for the rest of the day instead of graduating to 1d on the next
 * Good, which is what the button captions promise (DD-25, Anki's learning-step rule).
 */
function repsFor(state: SrsState, rating: Rating): number {
  if (rating === 'again') return 0
  if (rating === 'hard' && !isGraduated(state)) return state.reps
  return state.reps + 1
}

function easeFor(state: SrsState, rating: Rating): number {
  if (rating === 'again') return clampEase(state.ease + EASE_AGAIN)
  if (rating === 'hard') return clampEase(state.ease + EASE_HARD)
  if (rating === 'easy') return clampEase(state.ease + EASE_EASY)
  return clampEase(state.ease)
}

export const sm2: Scheduler = {
  id: 'sm2',

  initial(now: Date): SrsState {
    // Due immediately — a card enters the queue the moment it is saved (SRS §4.17).
    return {
      due_at: now.toISOString(),
      interval_days: 0,
      ease: INITIAL_EASE,
      reps: 0,
      reviewed_at: null,
    }
  },

  next(state: SrsState, rating: Rating, now: Date): SrsState {
    const interval_days = intervalFor(state, rating)
    return {
      due_at: addDays(now, interval_days),
      interval_days,
      ease: easeFor(state, rating),
      reps: repsFor(state, rating),
      reviewed_at: now.toISOString(),
    }
  },

  preview(state: SrsState, _now: Date): Record<Rating, number> {
    const minutes = (days: number) => days * 1440
    return {
      again: minutes(intervalFor(state, 'again')),
      hard: minutes(intervalFor(state, 'hard')),
      good: minutes(intervalFor(state, 'good')),
      easy: minutes(intervalFor(state, 'easy')),
    }
  },
}
