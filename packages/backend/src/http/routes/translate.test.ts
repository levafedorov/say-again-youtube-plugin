import { describe, it, expect, vi } from 'vitest'
import { MAX_TRANSLATE_TEXT_LENGTH } from '@say-again/shared'
import { createApp } from '../../app.js'
import { createTranslationService } from '../../services/translation-service.js'
import { translationUnavailable, unauthenticated, rateLimited } from '../../services/errors.js'
import type { TranslationProvider } from '../../providers/translation-provider.js'
import type { TranslationsCache } from '../../providers/translations-cache.js'
import type { TranslationBudget, TranslationBudgetDecision } from '../../providers/translation-budget.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { RateLimiter } from '../middleware/rate-limit.js'
import type { MiddlewareHandler } from 'hono'

const silentLogger = { error: vi.fn(), warn: vi.fn() }

function makeCache(overrides: Partial<TranslationsCache> = {}): TranslationsCache {
  return { get: vi.fn(async () => null), put: vi.fn(async () => {}), ...overrides }
}
function makeProvider(overrides: Partial<TranslationProvider> = {}): TranslationProvider {
  return { translate: vi.fn(async () => 'translated'), ...overrides }
}
// DD-36: the daily character budget, injected into the service exactly like the
// cache. The HTTP layer knows nothing about it — which is the point of the tests
// below: a refusal has to reach the wire through the EXISTING error seam.
const GRANTED: TranslationBudgetDecision = { granted: true, day: '2026-08-09', used: 500, budget: 20000 }
const REFUSED: TranslationBudgetDecision = { granted: false, day: '2026-08-09', used: 19_999, budget: 20000 }
function makeBudget(overrides: Partial<TranslationBudget> = {}): TranslationBudget {
  return { reserve: vi.fn(async () => ({ ...GRANTED })), ...overrides }
}

// Stub IdentityProvider and requireAuth for translate tests (not under test here).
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
const stubRequireAuth: MiddlewareHandler = async (_c, _next) => {
  throw unauthenticated()
}
// Stub CardsService — not under test in this file (AC14).
const stubCardsService = {
  list: vi.fn(async () => []),
  create: vi.fn(async () => {}),
  bulkCreate: vi.fn(async () => {}),
  delete: vi.fn(async () => {}),
  review: vi.fn(async () => {}),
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

// App wired through the REAL service with MOCKED provider + cache + budget (DD-11)
// — no network, no server bind; driven via Hono's app.request test client.
function buildApp(
  provider: TranslationProvider,
  cache: TranslationsCache,
  budget: TranslationBudget = makeBudget(),
  rateLimit?: RateLimiter,
) {
  const translationService = createTranslationService({ provider, cache, budget, logger: silentLogger })
  return createApp({ translationService, identityProvider: stubIdentityProvider, cardsService: stubCardsService, profilesService: stubProfilesService, billingService: stubBillingService, stripeWebhookVerifier: stubStripeWebhookVerifier, subscriptionService: stubSubscriptionService, requireAuth: stubRequireAuth, rateLimit })
}

function postJson(app: ReturnType<typeof buildApp>, body: unknown) {
  return app.request('/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// Posts a raw body under a chosen Content-Type. `contentType: null` sends NO
// Content-Type header at all — a byte body is used for that, because a string body
// makes fetch invent `text/plain;charset=UTF-8` on our behalf.
function postWithContentType(
  app: ReturnType<typeof buildApp>,
  contentType: string | null,
  body: string,
) {
  const bytes = new TextEncoder().encode(body)
  return app.request('/translate', {
    method: 'POST',
    headers: contentType === null ? {} : { 'content-type': contentType },
    body: bytes,
  })
}

const VALID_BODY = JSON.stringify({ text: 'cat', targetLang: 'ru' })

describe('POST /translate', () => {
  it('AC3: cache miss → calls provider, writes cache, returns { translation } (200)', async () => {
    const cache = makeCache()
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const res = await postJson(buildApp(provider, cache), { text: 'cat', targetLang: 'ru' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ translation: 'кот' })
    expect(provider.translate).toHaveBeenCalledWith('cat', 'ru')
    expect(cache.put).toHaveBeenCalledTimes(1)
  })

  it('AC4: cache hit → returns cached without calling the provider (200)', async () => {
    const cache = makeCache({ get: vi.fn(async () => 'кот') })
    const provider = makeProvider()
    const res = await postJson(buildApp(provider, cache), { text: 'cat', targetLang: 'ru' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ translation: 'кот' })
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('AC5: targetLang not in the supported list → 400 validation_failed', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider, makeCache()), { text: 'cat', targetLang: 'xx' })

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: { code: 'validation_failed', message: expect.any(String) },
    })
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('AC5: text over the cap → 400 validation_failed', async () => {
    const res = await postJson(buildApp(makeProvider(), makeCache()), {
      text: 'a'.repeat(MAX_TRANSLATE_TEXT_LENGTH + 1),
      targetLang: 'ru',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('AC5: empty text → 400 validation_failed', async () => {
    const res = await postJson(buildApp(makeProvider(), makeCache()), { text: '', targetLang: 'ru' })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('AC5: whitespace-only text → 400 validation_failed', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider, makeCache()), { text: '   ', targetLang: 'ru' })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('AC5/AC7: malformed JSON body → 400 validation_failed', async () => {
    const app = buildApp(makeProvider(), makeCache())
    const res = await app.request('/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('rejects an oversized body before parsing → 400 validation_failed, provider not called', async () => {
    // `junk` is a key Zod would simply strip (valid request otherwise), so a 400
    // here proves the body-size guard fires BEFORE JSON.parse / Zod validation.
    const provider = makeProvider()
    const res = await postJson(buildApp(provider, makeCache()), {
      text: 'cat',
      targetLang: 'ru',
      junk: 'x'.repeat(20 * 1024),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('AC6: vendor failure → 503 translation_unavailable, cache not written', async () => {
    const cache = makeCache()
    const provider = makeProvider({
      translate: vi.fn(async () => {
        throw translationUnavailable(new Error('vendor 5xx'))
      }),
    })
    const res = await postJson(buildApp(provider, cache), { text: 'cat', targetLang: 'ru' })

    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('translation_unavailable')
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('AC7: an unexpected error maps to 503/500 generic shape and leaks no internals', async () => {
    const provider = makeProvider({
      translate: vi.fn(async () => {
        throw new Error('SECRET stack detail with api-key=abc123')
      }),
    })
    const res = await postJson(buildApp(provider, makeCache()), { text: 'cat', targetLang: 'ru' })

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ error: { code: 'internal', message: 'An unexpected error occurred.' } })
    expect(JSON.stringify(body)).not.toContain('SECRET')
    expect(JSON.stringify(body)).not.toContain('api-key')
  })

  it('AC7: every error response uses the shared { error: { code, message } } shape', async () => {
    const res = await postJson(buildApp(makeProvider(), makeCache()), { text: 'cat', targetLang: 'xx' })
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['error'])
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message'])
  })
})

// DW-99 / AC-A1.x. The hole this closes: a browser treats `text/plain` as a
// "simple" request, so any web page in the world can POST a JSON body to this
// endpoint from its own JavaScript with NO preflight, nobody asked, and Google
// bills us for the translation. Requiring a declared JSON media type puts the
// preflight back, and CORS then refuses the stranger's page.
describe('POST /translate — the request must declare itself as JSON (AC-A1)', () => {
  it('AC-A1.1: a text/plain body — the no-preflight attack shape — is refused with 400 and never reaches the vendor', async () => {
    const provider = makeProvider()
    const budget = makeBudget()
    const res = await postWithContentType(
      buildApp(provider, makeCache(), budget),
      'text/plain',
      VALID_BODY,
    )

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: { code: 'validation_failed', message: 'Content type must be application/json.' },
    })
    // Nothing on the money path ran: no reservation, no vendor call.
    expect(provider.translate).not.toHaveBeenCalled()
    expect(budget.reserve).not.toHaveBeenCalled()
  })

  it('AC-A1.1: the other two CORS-simple media types are refused the same way', async () => {
    for (const type of [
      'text/plain;charset=UTF-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
    ]) {
      const provider = makeProvider()
      const res = await postWithContentType(buildApp(provider, makeCache()), type, VALID_BODY)
      expect(res.status, `content-type ${type}`).toBe(400)
      expect((await res.json()).error.code).toBe('validation_failed')
      expect(provider.translate, `content-type ${type}`).not.toHaveBeenCalled()
    }
  })

  it('AC-A1.2: plain application/json is accepted', async () => {
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const res = await postWithContentType(
      buildApp(provider, makeCache()),
      'application/json',
      VALID_BODY,
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ translation: 'кот' })
  })

  it('AC-A1.2: parameters and casing are tolerated — a charset must not break a real client', async () => {
    for (const type of [
      'application/json; charset=utf-8',
      'application/json;charset=UTF-8',
      'APPLICATION/JSON',
      'Application/Json; charset=utf-8',
      'application/json ; charset=utf-8',
    ]) {
      const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
      const res = await postWithContentType(buildApp(provider, makeCache()), type, VALID_BODY)
      expect(res.status, `content-type ${type}`).toBe(200)
      expect(await res.json()).toEqual({ translation: 'кот' })
    }
  })

  it('AC-A1.3: no Content-Type header at all → 400, vendor never called', async () => {
    const provider = makeProvider()
    const res = await postWithContentType(buildApp(provider, makeCache()), null, VALID_BODY)

    expect(res.status).toBe(400)
    expect((await res.json()).error.message).toBe('Content type must be application/json.')
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('AC-A1.4: the message is the safe field-level style — no stack, no SDK text', async () => {
    const res = await postWithContentType(buildApp(makeProvider(), makeCache()), 'text/plain', VALID_BODY)
    const body = await res.json()

    expect(Object.keys(body)).toEqual(['error'])
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message'])
    expect(body.error.message).toBe('Content type must be application/json.')
  })

  it('the gate runs BEFORE the body is parsed: a text/plain request with junk in it still gets the content-type answer', async () => {
    const res = await postWithContentType(buildApp(makeProvider(), makeCache()), 'text/plain', 'not json at all')

    expect(res.status).toBe(400)
    // Not "Request body must be valid JSON." — the body was never read.
    expect((await res.json()).error.message).toBe('Content type must be application/json.')
  })

  it('the gate runs AFTER the rate limiter: a throttled caller is told they are throttled, not that their header is wrong', async () => {
    const exhausted: RateLimiter = {
      middleware: () => async () => {
        throw rateLimited()
      },
    }
    const res = await postWithContentType(
      buildApp(makeProvider(), makeCache(), makeBudget(), exhausted),
      'text/plain',
      VALID_BODY,
    )

    expect(res.status).toBe(429)
    expect((await res.json()).error.code).toBe('rate_limited')
  })
})

// DW-99 / AC-A2.2. The refusal must be INDISTINGUISHABLE on the wire from a vendor
// failure: the client has handled that answer since Story 2.2, so nothing new
// reaches the screen — the card still saves as `pending` and a later retry fills
// the translation in (FR15, AC-59).
describe('POST /translate — the daily character budget on the wire (AC-A2)', () => {
  it('AC-A2.2: budget exhausted → 503 translation_unavailable, vendor never called', async () => {
    const provider = makeProvider()
    const cache = makeCache()
    const budget = makeBudget({ reserve: vi.fn(async () => ({ ...REFUSED })) })
    const res = await postJson(buildApp(provider, cache, budget), { text: 'cat', targetLang: 'ru' })

    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({
      error: {
        code: 'translation_unavailable',
        message: 'Translation is temporarily unavailable. Please try again later.',
      },
    })
    expect(provider.translate).not.toHaveBeenCalled()
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('AC-A2.2: the refusal is byte-identical to a vendor failure — no new code, no new status', async () => {
    const refused = await postJson(
      buildApp(makeProvider(), makeCache(), makeBudget({ reserve: vi.fn(async () => ({ ...REFUSED })) })),
      { text: 'cat', targetLang: 'ru' },
    )
    const vendorDown = await postJson(
      buildApp(
        makeProvider({
          translate: vi.fn(async () => {
            throw translationUnavailable(new Error('vendor 5xx'))
          }),
        }),
        makeCache(),
      ),
      { text: 'cat', targetLang: 'ru' },
    )

    expect(refused.status).toBe(vendorDown.status)
    expect(await refused.text()).toBe(await vendorDown.text())
  })

  it('fails CLOSED: a budget store that is down refuses the request instead of waving it through to the vendor', async () => {
    const provider = makeProvider()
    const budget = makeBudget({
      reserve: vi.fn(async () => {
        throw new Error('supabase unreachable')
      }),
    })
    const res = await postJson(buildApp(provider, makeCache(), budget), { text: 'cat', targetLang: 'ru' })

    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('translation_unavailable')
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('AC-A2.1: a cache hit answers 200 without spending a single character of the day', async () => {
    const budget = makeBudget()
    const res = await postJson(
      buildApp(makeProvider(), makeCache({ get: vi.fn(async () => 'кот') }), budget),
      { text: 'cat', targetLang: 'ru' },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ translation: 'кот' })
    expect(budget.reserve).not.toHaveBeenCalled()
  })

  it('AC-A2.1: a cache miss reserves the characters of the text before the vendor is called', async () => {
    const budget = makeBudget()
    const res = await postJson(buildApp(makeProvider(), makeCache(), budget), {
      text: 'cat',
      targetLang: 'ru',
    })

    expect(res.status).toBe(200)
    expect(budget.reserve).toHaveBeenCalledWith(3)
  })

  it('a request rejected by validation never reaches the budget either', async () => {
    // The reservation sits behind the two guards that already bound a request — the
    // 16 KB body cap and the 1000-character Zod cap — so no one request can reserve
    // more than 1000, and a malformed one reserves nothing.
    const budget = makeBudget()
    const res = await postJson(buildApp(makeProvider(), makeCache(), budget), {
      text: 'a'.repeat(MAX_TRANSLATE_TEXT_LENGTH + 1),
      targetLang: 'ru',
    })

    expect(res.status).toBe(400)
    expect(budget.reserve).not.toHaveBeenCalled()
  })
})
