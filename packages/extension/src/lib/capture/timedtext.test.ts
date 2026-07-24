import { describe, it, expect } from 'vitest'
import { parseJson3, parseJson3Cues, findSelectionStartMs, findSelectionEndMs, findSelectionWordStarts } from './timedtext'

describe('parseJson3', () => {
  it('flattens events/segs into ordered words with real spoken times', () => {
    const json = {
      events: [
        { tStartMs: 1000, segs: [{ utf8: 'Hello' }, { utf8: ' world', tOffsetMs: 500 }] },
        { tStartMs: 2000, segs: [{ utf8: 'again' }] },
      ],
    }
    expect(parseJson3(json)).toEqual([
      { w: 'hello', startMs: 1000 },
      { w: 'world', startMs: 1500 },
      { w: 'again', startMs: 2000 },
    ])
  })

  it('splits a multi-word seg into tokens that share the seg start', () => {
    const json = { events: [{ tStartMs: 5000, segs: [{ utf8: 'two words' }] }] }
    expect(parseJson3(json)).toEqual([
      { w: 'two', startMs: 5000 },
      { w: 'words', startMs: 5000 },
    ])
  })

  it('skips non-string / whitespace-only segs and tolerates missing events', () => {
    expect(parseJson3({})).toEqual([])
    expect(parseJson3({ events: [{ segs: [{ utf8: '\n' }, { utf8: 42 }] }] })).toEqual([])
  })
})

describe('parseJson3Cues', () => {
  // One seg per word so segStart == the word's spoken time; base tStartMs is added.
  const seg = (utf8: string, tOffsetMs: number) => ({ utf8, tOffsetMs })

  it('breaks on clause punctuation but only past the minimum, merging a short lead-in', () => {
    const json = {
      events: [
        {
          tStartMs: 1000,
          segs: [
            seg('Yes.', 0), // clause end, but below min → keeps accumulating
            seg('I', 100),
            seg('went', 200),
            seg('home', 300), // reaches min here (4 words), no punctuation yet
            seg('yesterday,', 400), // clause end AND past min → flush
            seg('and', 500),
            seg('then', 600),
            seg('we', 700),
            seg('left.', 800), // clause end past min → flush
          ],
        },
      ],
    }
    const cues = parseJson3Cues(json)
    expect(cues.map((c) => c.text)).toEqual(['Yes. I went home yesterday,', 'and then we left.'])
    // startMs is the first word's spoken time (base + offset).
    expect(cues.map((c) => c.startMs)).toEqual([1000, 1500])
    // Words keep the original display form (case + punctuation) for the karaoke line.
    expect(cues[0].words.map((w) => w.disp)).toEqual(['Yes.', 'I', 'went', 'home', 'yesterday,'])
    // …and the normalized token stays lowercase / punctuation-free.
    expect(cues[0].words.map((w) => w.w)).toEqual(['yes', 'i', 'went', 'home', 'yesterday'])
  })

  it('breaks on a speech pause past the minimum (punctuation-less ASR)', () => {
    // Lowercase, no punctuation (like real ASR). A 800 ms start-to-start gap after the
    // 4th word is a pause; the two words after it fall below min, so they ride along to
    // the final flush.
    const json = {
      events: [
        {
          tStartMs: 0,
          segs: [
            seg('so', 0),
            seg('then', 100),
            seg('we', 200),
            seg('walked', 300), // gap to next = 800 ms >= pause, and count == min → break
            seg('home', 1100),
            seg('together', 1200),
          ],
        },
      ],
    }
    const cues = parseJson3Cues(json)
    expect(cues.map((c) => c.text)).toEqual(['so then we walked', 'home together'])
    expect(cues.map((c) => c.words.length)).toEqual([4, 2])
  })

  it('force-breaks at the max word count when no pause or punctuation arrives', () => {
    const segs = Array.from({ length: 13 }, (_, i) => seg(`word${i}`, i * 100))
    const cues = parseJson3Cues({ events: [{ tStartMs: 0, segs }] })
    // 12-word cap → a 13-word run splits into 12 + 1.
    expect(cues.map((c) => c.words.length)).toEqual([12, 1])
  })

  it('drops ">>" speaker-change markers (standalone and glued) but keeps "<<...>>" titles', () => {
    const json = {
      events: [
        {
          tStartMs: 0,
          segs: [
            seg('>>', 0), // standalone speaker marker → dropped
            seg('read', 100),
            seg('the', 200),
            seg('<<Названия>>', 300), // title → kept verbatim (starts with '<')
            seg('>>now', 400), // glued leading marker → "now"
          ],
        },
      ],
    }
    const cues = parseJson3Cues(json)
    expect(cues.map((c) => c.text)).toEqual(['read the <<Названия>> now'])
  })

  it('tolerates missing events and blank segs', () => {
    expect(parseJson3Cues({})).toEqual([])
    expect(parseJson3Cues({ events: [{ segs: [{ utf8: '\n' }] }] })).toEqual([])
  })
})

describe('findSelectionStartMs', () => {
  // "the cat" appears twice (at 0 and at 3000) to exercise repeat disambiguation.
  const words = [
    { w: 'the', startMs: 0 },
    { w: 'cat', startMs: 1000 },
    { w: 'sat', startMs: 2000 },
    { w: 'the', startMs: 3000 },
    { w: 'cat', startMs: 4000 },
    { w: 'ran', startMs: 5000 },
  ]

  it('returns the spoken start of a matched phrase', () => {
    expect(findSelectionStartMs(words, 'sat', 2500)).toBe(2000)
  })

  it('disambiguates a repeated phrase toward the occurrence at/just-before currentTime', () => {
    expect(findSelectionStartMs(words, 'the cat', 4200)).toBe(3000)
    expect(findSelectionStartMs(words, 'the cat', 1200)).toBe(0)
  })

  it('falls back to the first word when the full phrase does not match', () => {
    expect(findSelectionStartMs(words, 'cat sprinted', 4200)).toBe(4000)
  })

  it('returns undefined for an empty selection, no match, or no words', () => {
    expect(findSelectionStartMs(words, '', 1000)).toBeUndefined()
    expect(findSelectionStartMs(words, 'dog', 1000)).toBeUndefined()
    expect(findSelectionStartMs([], 'cat', 1000)).toBeUndefined()
  })
})

describe('findSelectionEndMs', () => {
  const words = [
    { w: 'the', startMs: 0 },
    { w: 'cat', startMs: 1000 },
    { w: 'sat', startMs: 2000 },
    { w: 'the', startMs: 3000 },
    { w: 'cat', startMs: 4000 },
    { w: 'ran', startMs: 5000 },
  ]

  it('ends a single-word selection at the start of the NEXT word (its spoken span)', () => {
    // "sat" [2000] → ends where "the" [3000] begins.
    expect(findSelectionEndMs(words, 'sat', 2500)).toBe(3000)
  })

  it('ends a multi-word phrase after its LAST word — beyond the phrase-start cue', () => {
    // "the cat" chosen at 3000 (disambiguated toward 4200) → last word "cat" [4000],
    // next word "ran" [5000] → end 5000 (proves the end follows the phrase, not the line).
    expect(findSelectionEndMs(words, 'the cat', 4200)).toBe(5000)
    expect(findSelectionEndMs(words, 'the cat', 1200)).toBe(2000)
  })

  it('spans across a boundary: a phrase that ends past its first word runs to its real end', () => {
    // "sat the" [2000..3000] → last word "the" [3000], next word "cat" [4000] → end 4000.
    expect(findSelectionEndMs(words, 'sat the', 2500)).toBe(4000)
  })

  it('falls back to a nominal word length when the selection ends at the last word', () => {
    // "cat ran" → last word "ran" [5000] is final → 5000 + 600 (DEFAULT_LAST_WORD_MS).
    expect(findSelectionEndMs(words, 'cat ran', 5500)).toBe(5600)
  })

  it('returns undefined for a multi-word phrase that does NOT match consecutively (no first-word guess)', () => {
    // "cat sprinted" isn't a run here; findSelectionStartMs guesses the first word ("cat"),
    // but the END can't be trusted (would be ~one word past start), so it reports undefined
    // and the caller falls back to the cue boundary — a saved card doesn't shrink to a word.
    expect(findSelectionStartMs(words, 'cat sprinted', 4200)).toBe(4000)
    expect(findSelectionEndMs(words, 'cat sprinted', 4200)).toBeUndefined()
  })

  it('returns undefined for an empty selection, no match, or no words', () => {
    expect(findSelectionEndMs(words, '', 1000)).toBeUndefined()
    expect(findSelectionEndMs(words, 'dog', 1000)).toBeUndefined()
    expect(findSelectionEndMs([], 'cat', 1000)).toBeUndefined()
  })
})

describe('findSelectionWordStarts (8.3)', () => {
  const words = [
    { w: 'the', startMs: 0 },
    { w: 'cat', startMs: 1000 },
    { w: 'sat', startMs: 2000 },
    { w: 'the', startMs: 3000 },
    { w: 'cat', startMs: 4000 },
    { w: 'ran', startMs: 5000 },
  ]

  it('returns the per-word starts of a full consecutive match', () => {
    expect(findSelectionWordStarts(words, 'cat sat the', 1200)).toEqual([1000, 2000, 3000])
  })

  it('disambiguates a repeated phrase by the current time (prefers just-spoken)', () => {
    expect(findSelectionWordStarts(words, 'the cat', 500)).toEqual([0, 1000])
    expect(findSelectionWordStarts(words, 'the cat', 4200)).toEqual([3000, 4000])
  })

  it('returns undefined on a first-word-only fallback (no misaligned karaoke)', () => {
    expect(findSelectionWordStarts(words, 'cat sprinted', 4200)).toBeUndefined()
  })

  it('returns undefined for an empty selection or no words', () => {
    expect(findSelectionWordStarts(words, '', 1000)).toBeUndefined()
    expect(findSelectionWordStarts([], 'cat', 1000)).toBeUndefined()
  })
})
