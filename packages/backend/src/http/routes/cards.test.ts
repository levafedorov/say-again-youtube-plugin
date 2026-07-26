import { describe, it, expect, vi } from 'vitest'
import { createApp } from '../../app.js'
import type { TranslationService } from '../../services/translation-service.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { CardsService } from '../../services/cards-service.js'
import type { Card } from '@say-again/shared'
import { unauthenticated, serviceUnavailable, validationFailed } from '../../services/errors.js'
import type { MiddlewareHandler } from 'hono'

const MOCK_CARD: Card = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  platform: 'youtube',
  video_id: 'dQw4w9WgXcQ',
  video_title: 'Never Gonna Give You Up',
  video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  phrase_text: 'never gonna give you up',
  timestamp_seconds: 42,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
}

const mockTranslationService = {
  translate: vi.fn(),
} as unknown as TranslationService

const stubIdentityProvider: IdentityProvider = {
  signUp: vi.fn(),
  confirmEmail: vi.fn(),
  signIn: vi.fn(),
  refreshSession: vi.fn(),
  signOut: vi.fn(),
  getGoogleAuthorizeUrl: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
}

const authorizedMiddleware: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}
const unauthorizedMiddleware: MiddlewareHandler = async () => {
  throw unauthenticated()
}

function makeCardsService(overrides: Partial<CardsService> = {}): CardsService {
  return {
    list: vi.fn(async () => [MOCK_CARD]),
    create: vi.fn(async () => {}),
    bulkCreate: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
    review: vi.fn(async () => {}),
    ...overrides,
  }
}

// Stub ProfilesService — not under test in this file (AC14, grown AppDeps).
const stubProfilesService = {
  mergeSettings: vi.fn(async () => {}),
  getProfile: vi.fn(async () => ({
    native_language: null,
    hover_to_pause: false,
    subscription_status: 'free',
    card_limit: 100,
  })),
  updateProfile: vi.fn(async () => {}),
}

// Stub Stripe webhook deps — not under test in this file (Story 4.1, grown AppDeps).
const stubStripeWebhookVerifier = { constructEvent: vi.fn() }
const stubSubscriptionService = { handleEvent: vi.fn(async () => {}) }
const stubBillingService = { createPortalSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/test' })) }

function buildApp(cardsService: CardsService, requireAuth: MiddlewareHandler = authorizedMiddleware) {
  return createApp({
    translationService: mockTranslationService,
    identityProvider: stubIdentityProvider,
    cardsService,
    profilesService: stubProfilesService,
    billingService: stubBillingService,
    stripeWebhookVerifier: stubStripeWebhookVerifier,
    subscriptionService: stubSubscriptionService,
    requireAuth,
  })
}

// ──── GET /cards ──────────────────────────────────────────────────────────────

describe('GET /cards (AC7/AC8)', () => {
  it('returns the service list called with authed userId', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards', { method: 'GET' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([MOCK_CARD])
    expect(service.list).toHaveBeenCalledWith('user-uuid-123')
  })

  it('returns 401 without auth (AC9)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/cards', { method: 'GET' })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.list).not.toHaveBeenCalled()
  })

  it('returns 503 when service throws serviceUnavailable (AC10)', async () => {
    const service = makeCardsService({
      list: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/cards', { method: 'GET' })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

// ──── POST /cards ─────────────────────────────────────────────────────────────

describe('POST /cards (AC2/AC8/AC9/AC10)', () => {
  it('creates card, returns { ok: true }, passes userId from auth (AC2/AC8)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(MOCK_CARD),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(service.create).toHaveBeenCalledWith('user-uuid-123', MOCK_CARD)
  })

  it('returns 400 validation_failed for missing required field', async () => {
    const service = makeCardsService()
    const { id: _removed, ...incomplete } = MOCK_CARD
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(incomplete),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.create).not.toHaveBeenCalled()
  })

  it('returns 400 for invalid platform value', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...MOCK_CARD, platform: 'netflix' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 for invalid UUID id', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...MOCK_CARD, id: 'not-a-uuid' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 for malformed JSON body', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 401 without auth (AC9)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(MOCK_CARD),
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.create).not.toHaveBeenCalled()
  })

  it('returns 503 when service throws serviceUnavailable (AC10)', async () => {
    const service = makeCardsService({
      create: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(MOCK_CARD),
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

// ──── POST /cards/bulk (Story 3.5) ─────────────────────────────────────────────

describe('POST /cards/bulk (AC2/AC3/AC7/AC8/AC9)', () => {
  const MOCK_CARD_2: Card = {
    ...MOCK_CARD,
    id: 'a1b2c3d4-0000-4000-8000-000000000002',
    video_id: 'abc12345678',
    phrase_text: 'another phrase',
    timestamp_seconds: 7,
  }

  it('bulk-creates cards, returns { ok: true }, passes userId from auth (AC2/AC7)', async () => {
    const service = makeCardsService()
    const body = [MOCK_CARD, MOCK_CARD_2]
    const res = await buildApp(service).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(service.bulkCreate).toHaveBeenCalledWith('user-uuid-123', body)
  })

  it('accepts an empty array (no-op success)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([]),
    })
    expect(res.status).toBe(200)
    expect(service.bulkCreate).toHaveBeenCalledWith('user-uuid-123', [])
  })

  it('returns 400 validation_failed for a non-array body', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(MOCK_CARD),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.bulkCreate).not.toHaveBeenCalled()
  })

  it('returns 400 for an array containing a malformed card', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([MOCK_CARD, { ...MOCK_CARD_2, platform: 'netflix' }]),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.bulkCreate).not.toHaveBeenCalled()
  })

  it('returns 400 for an over-cap body (>100 cards)', async () => {
    const service = makeCardsService()
    const tooMany = Array.from({ length: 101 }, (_, i) => ({
      ...MOCK_CARD,
      id: `a1b2c3d4-0000-4000-8000-${String(i).padStart(12, '0')}`,
      timestamp_seconds: i,
    }))
    const res = await buildApp(service).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(tooMany),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.bulkCreate).not.toHaveBeenCalled()
  })

  it('returns 401 without auth (AC9)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([MOCK_CARD]),
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.bulkCreate).not.toHaveBeenCalled()
  })

  it('returns 503 when service throws serviceUnavailable (AC8)', async () => {
    const service = makeCardsService({
      bulkCreate: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([MOCK_CARD]),
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

// ──── DELETE /cards/:id ────────────────────────────────────────────────────────

describe('DELETE /cards/:id (AC3/AC8/AC9)', () => {
  it('deletes card, returns { ok: true }, passes userId and id (AC3/AC8)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards/some-card-id', { method: 'DELETE' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(service.delete).toHaveBeenCalledWith('user-uuid-123', 'some-card-id')
  })

  it('returns 401 without auth (AC9)', async () => {
    const service = makeCardsService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/cards/some-id', { method: 'DELETE' })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.delete).not.toHaveBeenCalled()
  })

  it('returns 503 when service throws serviceUnavailable (AC10)', async () => {
    const service = makeCardsService({
      delete: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/cards/some-id', { method: 'DELETE' })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

// ──── Error shape contract ─────────────────────────────────────────────────────

describe('Error shape contract (AC9)', () => {
  it('all error responses use { error: { code, message } } shape', async () => {
    const service = makeCardsService({
      list: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/cards', { method: 'GET' })
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['error'])
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message'])
  })
})

// ---------------------------------------------------------------------------
// Epic 12 (DD-26): POST /cards/:id/review
// ---------------------------------------------------------------------------

const REVIEW_BODY = {
  srs_due_at: '2026-08-01T00:00:00.000Z',
  srs_interval_days: 4,
  srs_ease: 2.5,
  srs_reps: 1,
  srs_reviewed_at: '2026-07-25T12:00:00.000Z',
}

describe('POST /cards/:id/review (Epic 12)', () => {
  it('records the rating for the AUTHED user, never a user id from the body', async () => {
    const service = makeCardsService()
    const app = buildApp(service)
    const res = await app.request('/cards/card-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...REVIEW_BODY, user_id: 'someone-else' }),
    })
    expect(res.status).toBe(200)
    expect(service.review).toHaveBeenCalledWith('user-uuid-123', 'card-1', REVIEW_BODY)
  })

  it('requires authentication', async () => {
    const app = buildApp(makeCardsService(), unauthorizedMiddleware)
    const res = await app.request('/cards/card-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(REVIEW_BODY),
    })
    expect(res.status).toBe(401)
  })

  it('rejects a body with no rating timestamp — it could not be ordered', async () => {
    const service = makeCardsService()
    const app = buildApp(service)
    const { srs_reviewed_at: _omit, ...withoutStamp } = REVIEW_BODY
    const res = await app.request('/cards/card-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withoutStamp),
    })
    expect(res.status).toBe(400)
    expect(service.review).not.toHaveBeenCalled()
  })

  it('surfaces an unstorable rating as 400, so the client stops retrying it', async () => {
    // The service turns a Postgres data exception (an unreadable timestamp, an
    // out-of-range rep count, a non-uuid id) into validation_failed. It must reach the
    // wire as 400 and NOT as 503: the extension retries a 503 forever, and a permanently
    // failing rating then blocks the whole account's down-sync (review 2026-07-26).
    const service = makeCardsService({
      review: vi.fn(async () => {
        throw validationFailed('This rating contains a value the card store cannot accept.')
      }),
    })
    const res = await buildApp(service).request('/cards/card-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...REVIEW_BODY, srs_reviewed_at: 'yesterday-ish' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('still returns 503 for a genuine store outage (that one IS worth retrying)', async () => {
    const service = makeCardsService({
      review: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/cards/card-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(REVIEW_BODY),
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })

  it('does not collide with DELETE /cards/:id', async () => {
    const service = makeCardsService()
    const app = buildApp(service)
    await app.request('/cards/card-1', { method: 'DELETE' })
    expect(service.delete).toHaveBeenCalledWith('user-uuid-123', 'card-1')
    expect(service.review).not.toHaveBeenCalled()
  })
})
