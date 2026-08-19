import { describe, expect, it } from 'vitest'
import { scoreAttempt, normalizeWord, splitWords } from './score'

describe('scoreAttempt', () => {
  it('gives a perfect repetition 100% and marks every word hit', () => {
    const r = scoreAttempt('I have never seen it', 'I have never seen it')
    expect(r.percent).toBe(100)
    expect(r.words.every((w) => w.hit)).toBe(true)
  })

  it('ignores case and punctuation — a speaker cannot pronounce a comma', () => {
    expect(scoreAttempt("Well, I don't know.", "well i don't know").percent).toBe(100)
  })

  it('marks exactly the words that were skipped', () => {
    const r = scoreAttempt('the quick brown fox', 'the brown fox')
    expect(r.words.map((w) => w.hit)).toEqual([true, false, true, true])
    expect(r.percent).toBe(75)
  })

  it('does not credit the right words said in the wrong order', () => {
    const r = scoreAttempt('one two three', 'three two one')
    expect(r.percent).toBeLessThan(100)
  })

  it('does not punish extra words the learner added', () => {
    expect(scoreAttempt('hello there', 'um hello uh there you know').percent).toBe(100)
  })

  it('scores silence as zero rather than throwing', () => {
    const r = scoreAttempt('hello there', '')
    expect(r.percent).toBe(0)
    expect(r.words.every((w) => !w.hit)).toBe(true)
  })

  it('keeps the printed spelling for display while comparing normalized', () => {
    expect(scoreAttempt('Hello, World!', 'hello world').words.map((w) => w.text))
      .toEqual(['Hello,', 'World!'])
  })

  it('treats a line of pure punctuation as nothing to score', () => {
    expect(scoreAttempt('— ...', 'anything').percent).toBe(0)
  })
})

describe('splitWords / normalizeWord', () => {
  it('drops tokens that carry no letters or digits', () => {
    expect(splitWords('a — b')).toEqual(['a', 'b'])
  })

  it("keeps an internal apostrophe so we're and were stay different words", () => {
    expect(normalizeWord("We're")).toBe("we're")
    expect(normalizeWord('were')).toBe('were')
  })
})
