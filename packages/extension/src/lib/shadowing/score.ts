// EXP-01 (AI shadowing): compare what the learner SAID against the subtitle line they
// were shadowing, and say — per word — what landed and what did not.
//
// This is deliberately a pure function over two strings. Everything unreliable (the
// microphone, the recogniser, the network) lives in `recognizer.ts`; everything the
// learner actually sees is decided here, where it can be tested without a browser.
//
// The comparison is a longest-common-subsequence alignment, not a set intersection.
// Order matters when you are imitating speech: saying the right words in the wrong
// order is not a correct repetition, and a set intersection would score it 100%.

/** One word of the TARGET line, with the verdict the learner sees as a colour. */
export interface ScoredWord {
  /** The word as it is printed in the subtitle line — original case and punctuation. */
  readonly text: string
  /** True when the learner said this word, in this position relative to the others. */
  readonly hit: boolean
}

export interface ShadowingScore {
  readonly words: readonly ScoredWord[]
  /** Whole-line result, 0–100, rounded. Empty target ⇒ 0. */
  readonly percent: number
}

/**
 * Strip a word down to what a speaker can actually be judged on: case and punctuation
 * are the writing system's, not the speaker's. `don't` keeps its apostrophe (it is a
 * different word from `dont` to nobody, but keeping it costs nothing and losing it
 * would merge `were` and `we're`).
 */
export function normalizeWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']/gu, '')
    .replace(/^'+|'+$/g, '')
}

/** Split a line into printable words, keeping the original spelling for display. */
export function splitWords(line: string): string[] {
  return line.split(/\s+/).filter((w) => normalizeWord(w).length > 0)
}

/**
 * Which target words appear, IN ORDER, in what the learner said.
 *
 * Classic LCS table. Lines are short (a subtitle cue, a dozen words at most), so the
 * O(n·m) table is free and the code stays readable.
 */
function alignedHits(target: readonly string[], said: readonly string[]): boolean[] {
  const n = target.length
  const m = said.length
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] =
        target[i] === said[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const hits = new Array<boolean>(n).fill(false)
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (target[i] === said[j]) {
      hits[i] = true
      i++
      j++
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      i++
    } else {
      j++
    }
  }
  return hits
}

/**
 * Score one attempt.
 *
 * `line` is the subtitle text as printed; `heard` is whatever the recogniser returned.
 * The percentage is share of the LINE that was hit — extra words the learner added are
 * not punished, because at this stage over-speaking is not the failure we care about
 * and punishing it makes the number feel arbitrary.
 */
export function scoreAttempt(line: string, heard: string): ShadowingScore {
  const printed = splitWords(line)
  const target = printed.map(normalizeWord)
  const said = splitWords(heard).map(normalizeWord)
  if (target.length === 0) return { words: [], percent: 0 }

  const hits = alignedHits(target, said)
  const words = printed.map((text, i) => ({ text, hit: hits[i] }))
  const hitCount = hits.filter(Boolean).length
  return { words, percent: Math.round((hitCount / target.length) * 100) }
}
