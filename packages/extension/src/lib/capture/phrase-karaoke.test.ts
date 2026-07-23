import { describe, it, expect } from 'vitest'
import { phraseKaraoke, karaokeIndexAt } from './phrase-karaoke'

const words = [
  { w: 'the', startMs: 0 },
  { w: 'cat', startMs: 1000 },
  { w: 'sat', startMs: 2000 },
  { w: 'the', startMs: 3000 },
  { w: 'cat', startMs: 4000 },
  { w: 'ran', startMs: 5000 },
]

describe('phraseKaraoke (8.3, FR30)', () => {
  it('pairs display words 1:1 with timed starts on a full match', () => {
    expect(phraseKaraoke('cat sat', words, 1200)).toEqual({
      dispWords: ['cat', 'sat'],
      startsMs: [1000, 2000],
    })
  })

  it('keeps display case/punctuation while matching on normalized tokens', () => {
    // tokenize folds "Cat," → "cat", so the timed match works; the pills still
    // render the display form the user captured.
    expect(phraseKaraoke('Cat, sat!', words, 1200)).toEqual({
      dispWords: ['Cat,', 'sat!'],
      startsMs: [1000, 2000],
    })
  })

  it('disambiguates a repeated phrase by the capture moment', () => {
    expect(phraseKaraoke('the cat', words, 4200)?.startsMs).toEqual([3000, 4000])
  })

  it('degrades on a punctuation-fold length mismatch (no drifting highlight)', () => {
    // "cat - sat": the dash is a display word but tokenize drops it → 3 display
    // words vs 2 timed starts → pairing would drift by one — must degrade.
    expect(phraseKaraoke('cat - sat', words, 1200)).toBeUndefined()
  })

  it('degrades when the phrase is not a consecutive run (first-word fallback)', () => {
    expect(phraseKaraoke('cat sprinted', words, 4200)).toBeUndefined()
  })

  it('degrades on a line-level (all-equal) timeline — no per-word signal', () => {
    const lineLevel = [
      { w: 'cat', startMs: 1000 },
      { w: 'sat', startMs: 1000 },
    ]
    expect(phraseKaraoke('cat sat', lineLevel, 1200)).toBeUndefined()
  })

  it('degrades on an empty phrase', () => {
    expect(phraseKaraoke('   ', words, 0)).toBeUndefined()
  })
})

describe('karaokeIndexAt', () => {
  const starts = [1000, 2000, 3000]

  it('is −1 before the first word', () => {
    expect(karaokeIndexAt(starts, 999)).toBe(-1)
  })

  it('tracks the word being spoken (last start ≤ t)', () => {
    expect(karaokeIndexAt(starts, 1000)).toBe(0)
    expect(karaokeIndexAt(starts, 2500)).toBe(1)
  })

  it('rests on the last word past the end (the loop-gap resting state)', () => {
    expect(karaokeIndexAt(starts, 99_000)).toBe(2)
  })
})
