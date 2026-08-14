// Acceptance tests for DW-147 / batch `throttle-bulk-billing` item 2, server side —
// criteria B6 (a payload genuinely larger than the endpoint accepts is still rejected)
// and B8 (POST /cards/bulk is rate-limited).
//
// Written from the acceptance criteria and the "Public interface" block in the batch
// journal; the implementation on `fix/bulk-upload-capacity` was not read (§13.6).
//
// The user-facing story underneath these: someone who has saved sixty phrases signs in
// for the first time. Today the extension builds a ~40 KB request, the global 16 KB cap
// refuses it before any handler runs, and the sign-in path goes on to hydrate — which
// treats the empty cloud as authoritative and deletes all sixty. The first describe
// block below is that request being accepted. The second is the reason accepting it is
// not a free lunch: a 16x larger body on an authenticated route with nothing bounding
// the rate.
import { describe, it, expect, vi } from 'vitest'
import type { MiddlewareHandler } from 'hono'
import { createApp } from '../../app.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { MAX_BULK_BODY_BYTES, MAX_BULK_CARDS, type Card } from '@say-again/shared'

const passAuth: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}

function makeCardsService() {
  return {
    list: vi.fn(async () => []),
    create: vi.fn(async () => {}),
    // Parameters declared, unused, on purpose: without them `vi.fn` infers an empty
    // argument tuple and `mock.calls[0]![1]` below is a compile error under
    // `tsconfig.check.json` — which vitest never sees, because it strips types instead
    // of checking them, so the file ran green while CI's typecheck job did not.
    bulkCreate: vi.fn(async (_userId: string, _cards: Card[]) => {}),
    delete: vi.fn(async () => {}),
    review: vi.fn(async () => {}),
  }
}

function buildApp(cardsService: ReturnType<typeof makeCardsService>, rateLimit?: ReturnType<typeof createRateLimiter>) {
  return createApp({
    translationService: { translate: vi.fn(async () => 'x') } as never,
    identityProvider: {
      signUp: vi.fn(), confirmEmail: vi.fn(), signIn: vi.fn(), refreshSession: vi.fn(),
      signOut: vi.fn(), getGoogleAuthorizeUrl: vi.fn(), requestPasswordReset: vi.fn(),
      updatePassword: vi.fn(),
    } as never,
    cardsService: cardsService as never,
    profilesService: { mergeSettings: vi.fn(), getProfile: vi.fn(), updateProfile: vi.fn() } as never,
    billingService: { createPortalSession: vi.fn() } as never,
    stripeWebhookVerifier: { constructEvent: vi.fn() } as never,
    subscriptionService: { handleEvent: vi.fn(async () => {}) } as never,
    requireAuth: passAuth,
    rateLimit,
  })
}

const encoder = new TextEncoder()
function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length
}

/** A schema-valid card whose serialised size is exactly `bytes`. */
function cardOfSize(i: number, bytes: number): Card {
  const base: Card = {
    id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`,
    platform: 'youtube',
    video_id: 'dQw4w9WgXcQ',
    video_title: 'A video title of a perfectly ordinary length',
    video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    phrase_text: '',
    timestamp_seconds: 1000 + i,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
  }
  return { ...base, phrase_text: 'x'.repeat(Math.max(0, bytes - jsonBytes(base))) }
}

/** DD-41's measured figure for one real card. */
const REALISTIC_CARD_BYTES = 679

function postBulk(app: ReturnType<typeof buildApp>, cards: Card[]) {
  return app.request('/cards/bulk', {
    method: 'POST',
    body: JSON.stringify(cards),
    headers: { 'content-type': 'application/json' },
  })
}

// ──────────────────────────────────────────────────────────────────────────────
// B6 — the cap is RAISED, deliberately, and not removed
// ──────────────────────────────────────────────────────────────────────────────

describe('POST /cards/bulk — capacity (B6)', () => {
  it('accepts a full first sign-in: one hundred realistic cards, ~68 KB', async () => {
    // The bug, stated as the behaviour that must now work. This body is ~68 KB against
    // today's 16 KB global cap, which is why a first sign-in with more than about two
    // dozen cards loses them.
    const cards = Array.from({ length: MAX_BULK_CARDS }, (_, i) => cardOfSize(i, REALISTIC_CARD_BYTES))
    expect(jsonBytes(cards)).toBeGreaterThan(16 * 1024)

    const service = makeCardsService()
    const res = await postBulk(buildApp(service), cards)

    expect(res.status).toBe(200)
    expect(service.bulkCreate).toHaveBeenCalledTimes(1)
    expect(service.bulkCreate.mock.calls[0]![1]).toHaveLength(MAX_BULK_CARDS)
  })

  it('accepts a body just under the endpoint cap', async () => {
    const perCard = Math.floor((MAX_BULK_BODY_BYTES - 4096) / MAX_BULK_CARDS)
    const cards = Array.from({ length: MAX_BULK_CARDS }, (_, i) => cardOfSize(i, perCard))
    expect(jsonBytes(cards)).toBeLessThan(MAX_BULK_BODY_BYTES)

    const service = makeCardsService()
    const res = await postBulk(buildApp(service), cards)
    expect(res.status).toBe(200)
    expect(service.bulkCreate).toHaveBeenCalledTimes(1)
  })

  it('rejects a body larger than the endpoint accepts, before the service is touched', async () => {
    // The cap is a bound, not a formality. This payload is schema-valid in every other
    // respect — the ONLY thing wrong with it is its size.
    const perCard = Math.ceil((MAX_BULK_BODY_BYTES * 1.2) / MAX_BULK_CARDS)
    const cards = Array.from({ length: MAX_BULK_CARDS }, (_, i) => cardOfSize(i, perCard))
    expect(jsonBytes(cards)).toBeGreaterThan(MAX_BULK_BODY_BYTES)

    const service = makeCardsService()
    const res = await postBulk(buildApp(service), cards)

    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.bulkCreate).not.toHaveBeenCalled()
  })

  it('the 16 KB global cap is untouched for the single-card create', async () => {
    // "Raised deliberately, never removed" — and raised for exactly one path. If the
    // opt-out were written as a prefix, every /cards route would quietly grow a 256 KB
    // body cap that nothing in this item asked for.
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards', {
      method: 'POST',
      body: JSON.stringify(cardOfSize(1, 20 * 1024)),
      headers: { 'content-type': 'application/json' },
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.create).not.toHaveBeenCalled()
  })

  it('the 16 KB global cap is untouched for the review route under /cards', async () => {
    const service = makeCardsService()
    const res = await buildApp(service).request('/cards/aaaaaaaa-0000-4000-8000-000000000001/review', {
      method: 'POST',
      body: `{"padding":"${'x'.repeat(20 * 1024)}"}`,
      headers: { 'content-type': 'application/json' },
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.review).not.toHaveBeenCalled()
  })

  it('the 16 KB global cap is untouched for every other route', async () => {
    const res = await buildApp(makeCardsService()).request('/translate', {
      method: 'POST',
      body: `{"padding":"${'x'.repeat(20 * 1024)}"}`,
      headers: { 'content-type': 'application/json' },
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('the element cap still applies: more cards than the schema allows is rejected', async () => {
    // Two caps in two units, and neither replaces the other (DD §5.3). A small-bodied
    // request with too many elements must still be refused.
    const cards = Array.from({ length: MAX_BULK_CARDS + 1 }, (_, i) => cardOfSize(i, 200))
    expect(jsonBytes(cards)).toBeLessThan(MAX_BULK_BODY_BYTES)

    const service = makeCardsService()
    const res = await postBulk(buildApp(service), cards)
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.bulkCreate).not.toHaveBeenCalled()
  })
})

// ──────────────────────────────────────────────────────────────────────────────
// B8 — the widened surface is bounded in the same change
// ──────────────────────────────────────────────────────────────────────────────

describe('POST /cards/bulk — rate limited (B8)', () => {
  /** Frozen clock: the window never rolls over inside a test. */
  function limiter() {
    const t = 1_700_000_000_000
    return createRateLimiter({ now: () => t })
  }

  const SMALL = [cardOfSize(1, 300)]

  it('a caller hammering the endpoint is eventually refused with 429 rate_limited', async () => {
    // The policy's numbers are the track's call, so this does not pin one. It pins the
    // thing that must be true whatever they are: there IS a bound, and crossing it is
    // a refusal rather than a 256 KB body accepted for the ten-thousandth time.
    const service = makeCardsService()
    const app = buildApp(service, limiter())

    const CEILING = 300
    let firstRefusalAt = -1
    let body: { error?: { code?: string } } = {}
    for (let i = 1; i <= CEILING; i++) {
      const res = await postBulk(app, SMALL)
      if (res.status === 429) {
        firstRefusalAt = i
        body = await res.json()
        break
      }
      expect(res.status).toBe(200)
    }

    expect(
      firstRefusalAt,
      `no request in ${CEILING} was throttled — POST /cards/bulk takes no limiter`,
    ).toBeGreaterThan(0)
    expect(body.error?.code).toBe('rate_limited')
  })

  it('the refusal happens before the service is reached', async () => {
    const service = makeCardsService()
    const app = buildApp(service, limiter())

    const CEILING = 300
    let refused = false
    for (let i = 1; i <= CEILING && !refused; i++) {
      const res = await postBulk(app, SMALL)
      refused = res.status === 429
      if (refused) {
        const callsAtRefusal = service.bulkCreate.mock.calls.length
        // One more refused request must not add a service call.
        const again = await postBulk(app, SMALL)
        expect(again.status).toBe(429)
        expect(service.bulkCreate.mock.calls.length).toBe(callsAtRefusal)
      }
    }
    expect(refused, `no request in ${CEILING} was throttled`).toBe(true)
  })

  it('a legitimate first sign-in of ten sequential chunks is NOT throttled', async () => {
    // B8's other half, and the one that would make the fix worse than the bug: a
    // throttle tight enough to refuse a real merge turns "your cards did not upload"
    // into a permanent state. Ten is read as "several sequential chunks" from B8; DD-41
    // says a normal first sign-in of up to 100 realistic cards is ONE request and that
    // chunking engages only for atypically large cards, so ten is already generous.
    const service = makeCardsService()
    const app = buildApp(service, limiter())
    const chunk = Array.from({ length: 60 }, (_, i) => cardOfSize(i, REALISTIC_CARD_BYTES))

    for (let i = 1; i <= 10; i++) {
      const res = await postBulk(app, chunk)
      expect(res.status, `chunk ${i} of a legitimate first sign-in was refused`).toBe(200)
    }
    expect(service.bulkCreate).toHaveBeenCalledTimes(10)
  })

  it('the bulk policy does NOT follow onto the ordinary single-card save', async () => {
    // Added after review, and it is the same thought the body-cap tests above already
    // carry: the widened rule is for ONE path, and nothing today pins it there. The
    // limiter is mounted on the `/bulk` handler; moving it to the router is one line
    // and looks tidier, and every /cards route would silently inherit "120 per five
    // minutes".
    //
    // What that would cost a real person, spelled out: somebody working through an
    // episode saves a phrase every few seconds. Past the hundred-and-twentieth save in
    // a five-minute window the backend starts refusing — the card is kept locally and
    // queued, never reaches the cloud, and the panel footer says "Server problem" until
    // the window rolls. Nothing in the suite would have gone red.
    const service = makeCardsService()
    const app = buildApp(service, limiter())

    // Comfortably past BULK_CARDS_RATE_LIMIT (MAX_BULK_CARDS + 20 = 120), on a frozen
    // clock, so the window cannot roll over and rescue a wrong answer.
    const ATTEMPTS = 200
    const card = cardOfSize(1, 300)
    for (let i = 1; i <= ATTEMPTS; i++) {
      const res = await app.request('/cards', {
        method: 'POST',
        body: JSON.stringify(card),
        headers: { 'content-type': 'application/json' },
      })
      expect(res.status, `single-card save ${i} of ${ATTEMPTS} was throttled by the BULK policy`).toBe(200)
    }
    expect(service.create).toHaveBeenCalledTimes(ATTEMPTS)
  })

  it('nor onto reading the card list', async () => {
    const service = makeCardsService()
    const app = buildApp(service, limiter())
    const ATTEMPTS = 200
    for (let i = 1; i <= ATTEMPTS; i++) {
      const res = await app.request('/cards')
      expect(res.status, `GET /cards ${i} of ${ATTEMPTS} was throttled by the BULK policy`).toBe(200)
    }
    expect(service.list).toHaveBeenCalledTimes(ATTEMPTS)
  })

  it('with no limiter injected the route is unthrottled, exactly as every other route', async () => {
    // `rateLimit` is optional on AppDeps so a unit test about cards has no opinion
    // about throttling. Adding the limiter must not change that.
    const service = makeCardsService()
    const app = buildApp(service)
    for (let i = 0; i < 50; i++) {
      const res = await postBulk(app, SMALL)
      expect(res.status).toBe(200)
    }
  })
})
