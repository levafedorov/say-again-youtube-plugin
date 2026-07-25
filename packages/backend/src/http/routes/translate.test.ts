import { describe, it, expect, vi } from 'vitest'
import { MAX_TRANSLATE_TEXT_LENGTH } from '@say-again/shared'
import { createApp } from '../../app.js'
import { createTranslationService } from '../../services/translation-service.js'
import { translationUnavailable, unauthenticated } from '../../services/errors.js'
import type { TranslationProvider } from '../../providers/translation-provider.js'
import type { TranslationsCache } from '../../providers/translations-cache.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { MiddlewareHandler } from 'hono'

const silentLogger = { error: vi.fn() }

function makeCache(overrides: Partial<TranslationsCache> = {}): TranslationsCache {
  return { get: vi.fn(async () => null), put: vi.fn(async () => {}), ...overrides }
}
function makeProvider(overrides: Partial<TranslationProvider> = {}): TranslationProvider {
  return { translate: vi.fn(async () => 'translated'), ...overrides }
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

// App wired through the REAL service with MOCKED provider + cache (DD-11) — no
// network, no server bind; driven via Hono's app.request test client.
function buildApp(provider: TranslationProvider, cache: TranslationsCache) {
  const translationService = createTranslationService({ provider, cache, logger: silentLogger })
  return createApp({ translationService, identityProvider: stubIdentityProvider, cardsService: stubCardsService, profilesService: stubProfilesService, billingService: stubBillingService, stripeWebhookVerifier: stubStripeWebhookVerifier, subscriptionService: stubSubscriptionService, requireAuth: stubRequireAuth })
}

function postJson(app: ReturnType<typeof buildApp>, body: unknown) {
  return app.request('/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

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
