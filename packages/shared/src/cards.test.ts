import { describe, it, expect } from 'vitest'
import {
  CardSchema,
  ReviewRequestSchema,
  fromSrsState,
  toSrsState,
  withSrsDefaults,
  type Card,
} from './cards.js'
import { MAX_EASE } from './srs/index.js'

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
    expect(c.srs_ease).toBe(MAX_EASE)
    expect(c.srs_reps).toBe(0)
    expect(c.srs_reviewed_at).toBeNull()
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
})
