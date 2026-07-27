// Story 8.3 (FR30, AC-78): pure pairing of a captured phrase's DISPLAY words with
// their spoken start times, for the in-card sand karaoke. All the "never show a
// misaligned highlight" discipline lives here, testable without a DOM:
// - the timed match must be a FULL consecutive run (findSelectionWordStarts);
// - the timed words must pair 1:1 with the display words (tokenize folds
//   punctuation-only pieces, so a length mismatch means the pairing would drift);
// - a degenerate all-equal timeline (line-level track) carries no per-word signal.
// Any failure → undefined → the popup renders the plain phrase.
import type { TranscriptWord } from './timedtext'
import { findSelectionWordStarts } from './timedtext'

export interface PhraseKaraoke {
  /** The phrase split into display words (what the popup renders as pills). */
  dispWords: string[]
  /** Spoken start (ms) of each display word, same indexing as dispWords. */
  startsMs: number[]
}

export function phraseKaraoke(
  phraseText: string,
  words: TranscriptWord[],
  aroundMs: number,
): PhraseKaraoke | undefined {
  const dispWords = phraseText.split(/\s+/).filter(Boolean)
  if (!dispWords.length) return undefined
  const startsMs = findSelectionWordStarts(words, phraseText, aroundMs)
  if (!startsMs || startsMs.length !== dispWords.length) return undefined
  // Line-level tracks give every word of a line the same start — "karaoke" there
  // would jump straight to the last word and stick. No signal → no highlight.
  if (startsMs.length > 1 && startsMs.every((s) => s === startsMs[0])) return undefined
  return { dispWords, startsMs }
}

/** Index of the word being spoken at `tMs`: the last start ≤ t; −1 before the first. */
export function karaokeIndexAt(startsMs: number[], tMs: number): number {
  let ans = -1
  for (let i = 0; i < startsMs.length; i++) {
    if (startsMs[i] <= tMs) ans = i
    else break
  }
  return ans
}
