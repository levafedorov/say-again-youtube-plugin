import { describe, it, expect } from 'vitest'
import { sm2, MIN_EASE, INITIAL_EASE, MAX_EASE, MAX_INTERVAL_DAYS } from './sm2.js'
import { RATINGS, type Rating, type SrsState } from './types.js'

const NOW = new Date('2026-07-24T12:00:00.000Z')
const minutesBetween = (fromIso: string, to: Date) =>
  (new Date(fromIso).getTime() - to.getTime()) / 60_000

const graduated = (over: Partial<SrsState> = {}): SrsState => ({
  due_at: NOW.toISOString(),
  interval_days: 10,
  ease: INITIAL_EASE,
  reps: 3,
  reviewed_at: '2026-07-14T12:00:00.000Z',
  ...over,
})

describe('sm2.initial', () => {
  it('makes a new card due immediately, unrated, at the starting ease', () => {
    const s = sm2.initial(NOW)
    expect(s.due_at).toBe(NOW.toISOString())
    expect(s.interval_days).toBe(0)
    expect(s.ease).toBe(INITIAL_EASE)
    expect(s.reps).toBe(0)
    expect(s.reviewed_at).toBeNull()
  })

  // The starting ease and the ease ceiling used to be the same constant, which quietly
  // made the Easy bonus a no-op on any card that had never been rated Hard or Again.
  it('starts below the ceiling, so there is headroom for the Easy bonus to use', () => {
    expect(INITIAL_EASE).toBeLessThan(MAX_EASE)
    expect(INITIAL_EASE).toBeGreaterThan(MIN_EASE)
  })

  // The `srs_ease` column in migration 007 defaults to 2.5. A card defaulted by Postgres
  // and one created here must be scheduled identically, so the two values have to match.
  it('uses the same starting ease as the database column default', () => {
    expect(INITIAL_EASE).toBe(2.5)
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

  // Hard means "I sort of got it" — the card has NOT been learned, so it must stay in the
  // steps. Counting it as a repetition used to mark the card graduated while it sat on the
  // 8-minute step, which is what made a single honest Hard haunt the learner all day.
  it('hard does not count as a repetition while the card is still in the learning steps', () => {
    const next = sm2.next(sm2.initial(NOW), 'hard', NOW)
    expect(next.reps).toBe(0)
    expect(next.interval_days).toBeCloseTo(8 / 1440, 9)
  })

  it('stays in the learning steps however often hard is pressed', () => {
    let s = sm2.initial(NOW)
    for (let i = 0; i < 5; i++) s = sm2.next(s, 'hard', NOW)
    expect(s.reps).toBe(0)
    expect(minutesBetween(s.due_at, NOW)).toBeCloseTo(8, 6)
  })

  // The regression test for the whole defect: hard then good must graduate the card to a
  // day, not to eight minutes times the ease.
  it('hard followed by good graduates the card to at least a day', () => {
    const afterHard = sm2.next(sm2.initial(NOW), 'hard', NOW)
    const afterGood = sm2.next(afterHard, 'good', NOW)
    expect(afterGood.interval_days).toBeGreaterThanOrEqual(1)
    expect(minutesBetween(afterGood.due_at, NOW)).toBeCloseTo(1440, 6)
    expect(afterGood.reps).toBe(1)
  })

  it('good on an untouched card graduates it and counts the repetition', () => {
    const next = sm2.next(sm2.initial(NOW), 'good', NOW)
    expect(next.reps).toBe(1)
    expect(next.interval_days).toBe(1)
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

  // Once the card IS graduated, hard keeps its old meaning: it is a pass, so it counts as
  // a repetition and the interval still grows, just by the small 1.2 factor.
  it('hard lowers the ease, grows the interval only slightly, and still counts', () => {
    const next = sm2.next(graduated(), 'hard', NOW)
    expect(next.interval_days).toBeCloseTo(12, 6)
    expect(next.ease).toBeCloseTo(2.35, 6)
    expect(next.reps).toBe(4)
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

  // A lapse has to put the card back at the START of the learning steps, otherwise the
  // relearning path would inherit the long interval it just failed on.
  it('a lapsed card re-enters the learning steps and graduates again on the next good', () => {
    const lapsed = sm2.next(graduated(), 'again', NOW)
    expect(lapsed.reps).toBe(0)
    expect(minutesBetween(lapsed.due_at, NOW)).toBeCloseTo(1, 6)

    // Hard during relearning keeps it in the steps, exactly as for a brand-new card...
    const stillLearning = sm2.next(lapsed, 'hard', NOW)
    expect(stillLearning.reps).toBe(0)
    expect(minutesBetween(stillLearning.due_at, NOW)).toBeCloseTo(8, 6)

    // ...and good takes it back out at one day, not at a multiple of eight minutes.
    const relearned = sm2.next(stillLearning, 'good', NOW)
    expect(relearned.interval_days).toBe(1)
    expect(relearned.reps).toBe(1)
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

  // The reward half of the Easy button: a card the learner keeps finding trivial has to be
  // able to get EASIER than the default, not merely climb back to it.
  it('lets easy push the ease above the starting value, up to the ceiling', () => {
    const once = sm2.next(graduated({ ease: INITIAL_EASE }), 'easy', NOW)
    expect(once.ease).toBeGreaterThan(INITIAL_EASE)

    let s = graduated({ ease: INITIAL_EASE })
    for (let i = 0; i < 10; i++) s = sm2.next({ ...s, interval_days: 10, reps: 3 }, 'easy', NOW)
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
    const states = [
      sm2.initial(NOW),
      // A card mid-learning-steps: the case where "graduated?" is answered by the shared
      // helper, so the caption and the button press must still agree.
      sm2.next(sm2.initial(NOW), 'hard', NOW),
      graduated(),
      graduated({ ease: MIN_EASE, interval_days: 0.5 }),
    ]
    for (const state of states) {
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
