// Spaced-repetition scheduling contract (DD-23, A-19).
//
// The review UI talks to THIS interface and never to an algorithm's internals:
// the four rating-button captions come from `preview()`, so swapping SM-2 for
// FSRS later is adding a second implementation, not touching the UI.

/** The four ratings, as literals — never numbers, so a future FSRS reads the same input. */
export type Rating = 'again' | 'hard' | 'good' | 'easy'

export const RATINGS: readonly Rating[] = ['again', 'hard', 'good', 'easy']

/**
 * The scheduling state of one card, as a value object. Mirrors the five `srs_*`
 * fields on the Card contract 1:1 (DD-22, A-20).
 */
export interface SrsState {
  /** ISO timestamp of the next review moment. */
  due_at: string
  /** Current interval in days; fractional below one day (learning steps). */
  interval_days: number
  /** SM-2 easiness factor, clamped to [MIN_EASE, MAX_EASE]. */
  ease: number
  /** Consecutive successful repetitions; reset to 0 by `again`. */
  reps: number
  /** ISO timestamp of the last rating — the conflict key for last-write-wins (DD-24). */
  reviewed_at: string | null
}

export interface Scheduler {
  /** Stable identifier of the algorithm, e.g. `sm2`. Recorded in tests and logs. */
  readonly id: string
  /** State for a brand-new card: due immediately (SRS §4.17). */
  initial(now: Date): SrsState
  /** The state produced by applying `rating` to `state` at `now`. Pure. */
  next(state: SrsState, rating: Rating, now: Date): SrsState
  /**
   * Minutes until the next due moment for each rating, without applying any of
   * them. This is what produces the "<1m / 8m / 1d / 4d" button captions.
   */
  preview(state: SrsState, now: Date): Record<Rating, number>
}
