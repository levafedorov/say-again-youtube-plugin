import { describe, it, expect } from 'vitest'
import { parseJson3, findSelectionStartMs } from './timedtext'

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
