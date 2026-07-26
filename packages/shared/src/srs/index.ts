// The one binding every consumer imports (DD-25, A-19). Swapping SM-2 for FSRS
// later is a one-line change here plus a second implementation file — the review
// UI, the storage shape and the sync path are untouched.
import { sm2 } from './sm2.js'
import type { Scheduler } from './types.js'

export const scheduler: Scheduler = sm2

export * from './types.js'
export { sm2, MIN_EASE, INITIAL_EASE, MAX_EASE, MAX_INTERVAL_DAYS } from './sm2.js'

/**
 * Default number of cards offered on the session start screen, capped by the due
 * count. A constant, not a user setting — the configurable daily review limit is
 * deferred (T-63).
 */
export const DEFAULT_SESSION_SIZE = 20
