// Story 8.2 (cross-video deck replay) — an IN-MEMORY companion to the reload-surviving
// `local:pendingCardReplay` record. The persisted record is one-shot (consumed on the
// first content-script mount after the reload), but that alone isn't enough:
//
//   • On a fresh watch page YouTube keeps rewriting the URL while it hydrates (dropping
//     the `?t=` it just applied, adding tracking params), and around every ad it swaps
//     the player. Our content script rebuilds the WHOLE Vue app on each such
//     `wxt:locationchange` (see entrypoints/content/index.ts). With only the one-shot
//     record, the first mount consumes it and opens the replica — then the next
//     hydration/ad remount tears that app down and, the record already gone, never
//     brings the card back. The user sees the card flash and vanish.
//
// This module-level latch fixes that: the JS module persists across app re-mounts
// within one document, so each remount re-opens the same replica until the user
// dismisses it (or it expires). It is gone after a FULL reload (the module
// re-initializes), so a plain reload never reopens a card — the one-shot guarantee holds.
export interface ReplayLatch {
  cardId: string
  videoId: string
  /** ms-since-epoch after which the latch stops trying (bounds a stuck ad / never-ready). */
  expiresAt: number
  /** Set once the fragment replay has fired, so later remounts re-show the card
   *  without yanking playback back to the phrase start again. */
  opened?: boolean
}

// Generous window: it only has to outlast a fresh page's hydration churn plus any
// pre-roll ad break (which can be a couple of unskippable spots). The latch is
// naturally scoped to this document and this video and is cleared on dismiss, so a
// long TTL costs nothing.
export const REPLAY_LATCH_TTL_MS = 5 * 60 * 1000

let latch: ReplayLatch | null = null

export function setReplayLatch(next: ReplayLatch): void {
  latch = next
}

export function getReplayLatch(): ReplayLatch | null {
  return latch
}

export function clearReplayLatch(): void {
  latch = null
}
