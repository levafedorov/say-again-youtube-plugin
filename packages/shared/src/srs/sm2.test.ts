import { describe, it, expect } from 'vitest'
import { sm2, MIN_EASE, MAX_EASE, MAX_INTERVAL_DAYS } from './sm2.js'
import { RATINGS, type Rating, type SrsState } from './types.js'

const NOW = new Date('2026-07-24T12:00:00.000Z')
const minutesBetween = (fromIso: string, to: Date) =>
  (new Date(fromIso).getTime() - to.getTime()) / 60_000

const graduated = (over: Partial<SrsState> = {}): SrsState => ({
  due_at: NOW.toISOString(),
  interval_days: 10,
  ease: 2.5,
  reps: 3,
  reviewed_at: '2026-07-14T12:00:00.000Z',
  ...over,
})

describe('sm2.initial', () => {
  it('makes a new card due immediately, unrated, at the maximum ease', () => {
    const s = sm2.initial(NOW)
    expect(s.due_at).toBe(NOW.toISOString())
    expect(s.interval_days).toBe(0)
    expect(s.ease).toBe(MAX_EASE)
    expect(s.reps).toBe(0)
    expect(s.reviewed_at).toBeNull()
  })
})

describe('sm2.next on a new card (the learning steps behind the button captions)', () => {
  const cases: Array<[Rating, number]> = [
    ['again', 1],
    ['hard', 8],
    ['good', 1440],
    ['easy', 4 * 1440],
  ]
  it.each(cases)('%s schedules the card %i minutes out', (rating, minutes) => {
    const next = sm2.next(sm2.initial(NOW), rating, NOW)
    expect(minutesBetween(next.due_at, NOW)).toBeCloseTo(minutes, 6)
  })

  it('stamps the rating moment on every rating', () => {
    for (const rating of RATINGS) {
      expect(sm2.next(sm2.initial(NOW), rating, NOW).reviewed_at).toBe(NOW.toISOString())
    }
  })
})

describe('sm2.next on a graduated card (AC-17: four distinct outcomes)', () => {
  it('orders the intervals again < hard < good < easy', () => {
    const s = graduated()
    const days = (r: Rating) => sm2.next(s, r, NOW).interval_days
    expect(days('again')).toBeLessThan(days('hard'))
    expect(days('hard')).toBeLessThan(days('good'))
    expect(days('good')).toBeLessThan(days('easy'))
  })

  it('again resets the repetition count and lowers the ease', () => {
    const next = sm2.next(graduated(), 'again', NOW)
    expect(next.reps).toBe(0)
    expect(next.ease).toBeLessThan(2.5)
    expect(next.interval_days).toBeLessThan(1)
  })

  it('good grows the interval by the ease and leaves the ease alone', () => {
    const s = graduated({ ease: 2.0 })
    const next = sm2.next(s, 'good', NOW)
    expect(next.interval_days).toBeCloseTo(20, 6)
    expect(next.ease).toBe(2.0)
    expect(next.reps).toBe(4)
  })

  it('hard lowers the ease and grows the interval only slightly', () => {
    const next = sm2.next(graduated(), 'hard', NOW)
    expect(next.interval_days).toBeCloseTo(12, 6)
    expect(next.ease).toBeCloseTo(2.35, 6)
  })

  it('easy grows faster than good and raises the ease', () => {
    const s = graduated({ ease: 2.0 })
    const next = sm2.next(s, 'easy', NOW)
    expect(next.interval_days).toBeCloseTo(26, 6)
    expect(next.ease).toBeCloseTo(2.15, 6)
  })

  it('due_at is always now plus the new interval', () => {
    for (const rating of RATINGS) {
      const next = sm2.next(graduated(), rating, NOW)
      expect(minutesBetween(next.due_at, NOW)).toBeCloseTo(next.interval_days * 1440, 4)
    }
  })
})

describe('sm2 clamping', () => {
  it('never lets the ease fall below the floor, however often again is pressed', () => {
    let s = graduated()
    for (let i = 0; i < 20; i++) s = sm2.next({ ...s, reps: 3, interval_days: 10 }, 'again', NOW)
    expect(s.ease).toBe(MIN_EASE)
  })

  it('never lets the ease rise above the ceiling', () => {
    let s = graduated({ ease: MIN_EASE })
    for (let i = 0; i < 20; i++) s = sm2.next(s, 'easy', NOW)
    expect(s.ease).toBe(MAX_EASE)
  })

  it('caps the interval so a long-lived card cannot be scheduled past the ceiling', () => {
    let s = graduated({ interval_days: 300 })
    for (let i = 0; i < 10; i++) s = sm2.next(s, 'easy', NOW)
    expect(s.interval_days).toBe(MAX_INTERVAL_DAYS)
  })
})

describe('sm2.preview', () => {
  // The property that keeps the button captions honest: what the button SAYS is what
  // pressing it DOES. Without this, the caption is a second implementation of the rules.
  it('matches what next() actually produces, for every rating and both card ages', () => {
    for (const state of [sm2.initial(NOW), graduated(), graduated({ ease: MIN_EASE, interval_days: 0.5 })]) {
      const preview = sm2.preview(state, NOW)
      for (const rating of RATINGS) {
        expect(preview[rating]).toBeCloseTo(sm2.next(state, rating, NOW).interval_days * 1440, 6)
      }
    }
  })
})

describe('sm2 purity', () => {
  it('returns the same output for the same input and never mutates the state given to it', () => {
    const s = graduated()
    const snapshot = JSON.stringify(s)
    const a = sm2.next(s, 'good', NOW)
    const b = sm2.next(s, 'good', NOW)
    expect(a).toEqual(b)
    expect(JSON.stringify(s)).toBe(snapshot)
  })
})
