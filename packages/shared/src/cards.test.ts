import { describe, it, expect } from 'vitest'
import {
  CardSchema,
  ReviewRequestSchema,
  fromSrsState,
  toSrsState,
  withSrsDefaults,
  type Card,
} from './cards.js'
import { INITIAL_EASE, MAX_EASE, MAX_INTERVAL_DAYS, MIN_EASE } from './srs/index.js'

const legacyCard = {
  id: '11111111-1111-4111-8111-111111111111',
  platform: 'youtube' as const,
  video_id: 'abc',
  video_title: 'A video',
  video_url: 'https://www.youtube.com/watch?v=abc',
  phrase_text: 'the sound of the eighties',
  timestamp_seconds: 220.5,
  created_at: '2026-07-01T10:00:00.000Z',
  translation: null,
  translation_status: 'pending' as const,
  translation_lang: null,
}

describe('CardSchema backward compatibility (A-20)', () => {
  it('accepts a card with no SRS fields, so a pre-Epic-12 client can still save', () => {
    const parsed = CardSchema.safeParse(legacyCard)
    expect(parsed.success).toBe(true)
  })

  it('accepts a card that carries the SRS fields', () => {
    const parsed = CardSchema.safeParse({
      ...legacyCard,
      srs_due_at: '2026-07-01T10:00:00.000Z',
      srs_interval_days: 0,
      srs_ease: 2.5,
      srs_reps: 0,
      srs_reviewed_at: null,
    })
    expect(parsed.success).toBe(true)
  })

  it('still rejects a card that breaks an existing rule', () => {
    expect(CardSchema.safeParse({ ...legacyCard, id: 'not-a-uuid' }).success).toBe(false)
  })
})

describe('withSrsDefaults', () => {
  it('makes a legacy card due at its own save moment, at the defaults', () => {
    const c = withSrsDefaults(legacyCard as Card)
    expect(c.srs_due_at).toBe(legacyCard.created_at)
    expect(c.srs_interval_days).toBe(0)
    expect(c.srs_ease).toBe(INITIAL_EASE)
    expect(c.srs_reps).toBe(0)
    expect(c.srs_reviewed_at).toBeNull()
  })

  // Pinned to the literal number, not just to the constant: this is the value migration
  // 007 already wrote into every existing row, so drifting away from it here would make
  // the same card behave differently depending on whether the ease came from the database
  // or from this default.
  it('defaults a pre-Epic-12 card to an ease of 2.5, matching the database column default', () => {
    expect(withSrsDefaults(legacyCard as Card).srs_ease).toBe(2.5)
    expect(withSrsDefaults(legacyCard as Card).srs_ease).toBeLessThan(MAX_EASE)
  })

  it('leaves an already-scheduled card untouched (idempotent)', () => {
    const scheduled: Card = {
      ...legacyCard,
      srs_due_at: '2026-08-01T00:00:00.000Z',
      srs_interval_days: 12,
      srs_ease: 1.9,
      srs_reps: 4,
      srs_reviewed_at: '2026-07-20T00:00:00.000Z',
    }
    expect(withSrsDefaults(scheduled)).toEqual(scheduled)
    expect(withSrsDefaults(withSrsDefaults(scheduled))).toEqual(scheduled)
  })

  it('never touches the non-SRS fields', () => {
    const c = withSrsDefaults(legacyCard as Card)
    expect(c.phrase_text).toBe(legacyCard.phrase_text)
    expect(c.created_at).toBe(legacyCard.created_at)
    expect(c.translation_status).toBe('pending')
  })
})

describe('toSrsState / fromSrsState', () => {
  it('round-trips a card through the scheduler value object', () => {
    const card: Card = {
      ...legacyCard,
      srs_due_at: '2026-08-01T00:00:00.000Z',
      srs_interval_days: 12,
      srs_ease: 1.9,
      srs_reps: 4,
      srs_reviewed_at: '2026-07-20T00:00:00.000Z',
    }
    expect(fromSrsState(toSrsState(card))).toEqual({
      srs_due_at: card.srs_due_at,
      srs_interval_days: card.srs_interval_days,
      srs_ease: card.srs_ease,
      srs_reps: card.srs_reps,
      srs_reviewed_at: card.srs_reviewed_at,
    })
  })
})

describe('ReviewRequestSchema (DD-26)', () => {
  const body = {
    srs_due_at: '2026-08-01T00:00:00.000Z',
    srs_interval_days: 12,
    srs_ease: 1.9,
    srs_reps: 4,
    srs_reviewed_at: '2026-07-20T00:00:00.000Z',
  }

  it('accepts a complete rating body', () => {
    expect(ReviewRequestSchema.safeParse(body).success).toBe(true)
  })

  it('rejects a body with no rating timestamp — it could not be ordered against the stored one', () => {
    const { srs_reviewed_at: _omitted, ...withoutStamp } = body
    expect(ReviewRequestSchema.safeParse(withoutStamp).success).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_reviewed_at: null }).success).toBe(false)
  })

  // Everything below has to fail HERE. Anything the schema waves through lands in a
  // timestamptz or double-precision column; when Postgres refuses the cast the client sees
  // a 503, treats it as temporary, and retries the same doomed request forever — which
  // also blocks hydration, so the user's other devices silently stop syncing down.
  it('rejects a rating timestamp that is not an ISO datetime', () => {
    for (const bad of ['', 'yesterday', '2026-08-01', 'now()', '2026-13-45T99:99:99Z']) {
      expect(ReviewRequestSchema.safeParse({ ...body, srs_reviewed_at: bad }).success).toBe(false)
      expect(ReviewRequestSchema.safeParse({ ...body, srs_due_at: bad }).success).toBe(false)
    }
  })

  it('accepts both spellings a real client produces: a Z timestamp and an offset one', () => {
    expect(ReviewRequestSchema.safeParse({ ...body, srs_due_at: '2026-08-01T00:00:00Z' }).success).toBe(true)
    expect(
      ReviewRequestSchema.safeParse({ ...body, srs_due_at: '2026-08-01T02:00:00+02:00' }).success,
    ).toBe(true)
  })

  it('rejects an interval outside what the scheduler can ever produce', () => {
    expect(ReviewRequestSchema.safeParse({ ...body, srs_interval_days: -1 }).success).toBe(false)
    expect(
      ReviewRequestSchema.safeParse({ ...body, srs_interval_days: MAX_INTERVAL_DAYS + 1 }).success,
    ).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_interval_days: Number.NaN }).success).toBe(false)
    expect(
      ReviewRequestSchema.safeParse({ ...body, srs_interval_days: Number.POSITIVE_INFINITY }).success,
    ).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_interval_days: 0 }).success).toBe(true)
    expect(
      ReviewRequestSchema.safeParse({ ...body, srs_interval_days: MAX_INTERVAL_DAYS }).success,
    ).toBe(true)
  })

  it('rejects an ease outside the clamp the scheduler guarantees', () => {
    expect(ReviewRequestSchema.safeParse({ ...body, srs_ease: MIN_EASE - 0.1 }).success).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_ease: MAX_EASE + 0.1 }).success).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_ease: MIN_EASE }).success).toBe(true)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_ease: MAX_EASE }).success).toBe(true)
  })

  it('rejects a repetition count that is negative or fractional', () => {
    expect(ReviewRequestSchema.safeParse({ ...body, srs_reps: -1 }).success).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_reps: 1.5 }).success).toBe(false)
    expect(ReviewRequestSchema.safeParse({ ...body, srs_reps: 0 }).success).toBe(true)
  })
})
