// CORS for the extension's own pages (Firefox support).
//
// The defect these guard against was invisible for the whole life of the backend
// because Chrome MV3's service-worker fetch under `host_permissions` is exempt
// from CORS and never preflights. Firefox MV3's background is an event page with a
// real `moz-extension://` origin, so it does preflight — and every preflight met a
// 404. Measured 2026-08-06 against the running dev backend:
//
//     OPTIONS /translate  ->  404 Not Found   (no CORS headers)
//     POST    /translate  ->  200 OK
//
// These drive the WHOLE app (`createApp`), not the middleware in isolation, because
// the bug was never in a CORS implementation — there was none — it was in what the
// ROUTER does with an OPTIONS nobody registered. A test of the middleware alone
// would have passed while the product stayed broken.
import { describe, it, expect, vi } from 'vitest'
import { createApp } from '../../app.js'
import { isExtensionOrigin } from './cors.js'
import { unauthenticated } from '../../services/errors.js'
import type { MiddlewareHandler } from 'hono'
import type { TranslationService } from '../../services/translation-service.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { CardsService } from '../../services/cards-service.js'

// A real Firefox origin shape: a per-installation UUID, unknowable at build time.
const FIREFOX_ORIGIN = 'moz-extension://d5f7a0b1-2c3d-4e5f-a6b7-c8d9e0f1a2b3'
// A real Chrome origin shape: the 32-letter unpacked/store extension id.
const CHROME_ORIGIN = 'chrome-extension://mnbvcxzlkjhgfdsapoiuytrewqasdfgh'

// ──── app harness ─────────────────────────────────────────────────────────────

const stubTranslationService = {
  translate: vi.fn(async () => ({ translation: 'привет', status: 'ok' })),
} as unknown as TranslationService

const stubIdentityProvider = {
  signUp: vi.fn(),
  confirmEmail: vi.fn(),
  signIn: vi.fn(),
  refreshSession: vi.fn(),
  signOut: vi.fn(async () => {}),
  getGoogleAuthorizeUrl: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
} as unknown as IdentityProvider

const stubCardsService = {
  list: vi.fn(async () => []),
  create: vi.fn(async () => {}),
  bulkCreate: vi.fn(async () => {}),
  delete: vi.fn(async () => {}),
  review: vi.fn(async () => {}),
} as unknown as CardsService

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
const stubBillingService = {
  createPortalSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/test' })),
}
const stubStripeWebhookVerifier = { constructEvent: vi.fn() }
const stubSubscriptionService = { handleEvent: vi.fn(async () => {}) }

const authorized: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}
const unauthorized: MiddlewareHandler = async () => {
  throw unauthenticated()
}

function buildApp(requireAuth: MiddlewareHandler = authorized) {
  return createApp({
    translationService: stubTranslationService,
    identityProvider: stubIdentityProvider,
    cardsService: stubCardsService,
    profilesService: stubProfilesService,
    billingService: stubBillingService,
    stripeWebhookVerifier: stubStripeWebhookVerifier,
    subscriptionService: stubSubscriptionService,
    requireAuth,
  })
}

// A browser preflight, byte-shaped like the real thing: OPTIONS, an Origin, the
// method it intends, the headers it intends — and NO Authorization, because a
// browser never sends credentials or a bearer token on a preflight. That last
// absence is the whole reason a preflight cannot be allowed to reach `requireAuth`.
function preflight(
  app: ReturnType<typeof buildApp>,
  path: string,
  method: string,
  origin: string,
  requestHeaders = 'content-type,authorization',
) {
  return app.request(path, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': requestHeaders,
    },
  })
}

// ──── the origin rule ─────────────────────────────────────────────────────────

describe('isExtensionOrigin — the origin rule', () => {
  it.each([
    ['a Firefox per-installation UUID origin', FIREFOX_ORIGIN],
    ['a Chrome extension origin', CHROME_ORIGIN],
    ['a Firefox UUID with no hyphens', 'moz-extension://d5f7a0b12c3d4e5fa6b7c8d9e0f1a2b3'],
  ])('admits %s', (_label, origin) => {
    expect(isExtensionOrigin(origin)).toBe(true)
  })

  it.each([
    // The case that matters: no web page, ever, gets a read grant.
    ['an ordinary https site', 'https://evil.example'],
    ['an http site', 'http://localhost:3000'],
    ['a site whose host merely LOOKS like a scheme', 'https://moz-extension.evil.example'],
    // A sandboxed document sends the literal string `null`.
    ['the opaque origin', 'null'],
    ['no Origin header at all', ''],
    // Defence in depth: these could not be real Origin headers, and are refused
    // rather than reflected — userinfo would otherwise parse to a foreign host.
    ['userinfo smuggling a foreign host', 'moz-extension://evil.com@attacker.test'],
    ['a trailing path', 'moz-extension://abc/'],
    ['a port', 'moz-extension://abc:8080'],
    ['an empty host', 'moz-extension://'],
    // We ship no Safari artifact, so we grant no Safari origin.
    ['a Safari extension origin we do not build for', 'safari-web-extension://abc'],
    ['a scheme we simply do not know', 'ms-browser-extension://abc'],
    // THE BYTE-EXACT ROUND TRIP, AND NOTHING ELSE, CATCHES THESE. Added by the
    // 2026-08-06 review, which deleted that final `=== origin` line and watched all
    // 168 CORS tests stay green — the guard the file calls load-bearing was held by
    // nothing. The reason it is needed is not obvious: the WHATWG URL parser SILENTLY
    // DELETES every tab, CR and LF from its input before parsing. So
    // `moz-extension://ab\r\ncd` parses to the wholly ordinary host `abcd`, has no
    // userinfo, no port, no path, and matches the host pattern — it clears every other
    // guard. Echoing back what ARRIVED rather than what parsed would then put a
    // carriage return inside a response header. No HTTP stack delivers such an Origin
    // today (Node's parser refuses CR/LF and trims surrounding spaces), which is
    // exactly why only a direct test can keep the guard alive.
    ['CR/LF that the URL parser silently strips out', 'moz-extension://ab\r\ncd'],
    ['a tab that the URL parser silently strips out', 'moz-extension://ab\tcd'],
    ['leading whitespace that the URL parser silently trims', ' moz-extension://abc'],
    ['trailing whitespace that the URL parser silently trims', 'moz-extension://abc '],
  ])('refuses %s', (_label, origin) => {
    expect(isExtensionOrigin(origin)).toBe(false)
  })
})

// ──── the preflight, on every route the extension calls ───────────────────────

describe('preflight — the 404 that broke Firefox', () => {
  it('OPTIONS /translate from a Firefox origin answers 204, not 404', async () => {
    const res = await preflight(buildApp(), '/translate', 'POST', FIREFOX_ORIGIN)
    // The measured defect, inverted: this was 404 with no CORS header at all.
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN)
  })

  // Every path the extension actually fetches, read out of the client rather than
  // guessed: translation, analytics, all of auth, cards, profile, billing.
  it.each([
    ['/translate', 'POST'],
    ['/a/e', 'POST'],
    ['/auth/signup', 'POST'],
    ['/auth/signin', 'POST'],
    ['/auth/confirm-email', 'POST'],
    ['/auth/oauth/google', 'POST'],
    ['/auth/password-reset', 'POST'],
    ['/auth/password-update', 'POST'],
    ['/auth/refresh', 'POST'],
    ['/auth/signout', 'POST'],
    ['/cards', 'GET'],
    ['/cards', 'POST'],
    ['/cards/bulk', 'POST'],
    ['/cards/a1b2c3d4-0000-4000-8000-000000000001/review', 'POST'],
    ['/cards/a1b2c3d4-0000-4000-8000-000000000001', 'DELETE'],
    ['/profile', 'GET'],
    ['/profile', 'PATCH'],
    ['/profile/merge', 'POST'],
    ['/billing/portal', 'POST'],
  ])('%s (%s) is preflighted successfully', async (path, method) => {
    const res = await preflight(buildApp(), path, method, FIREFOX_ORIGIN)
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN)
    // The method the browser announced must appear, or it refuses the real call.
    expect(res.headers.get('access-control-allow-methods')?.split(',')).toContain(method)
  })

  it('names both request headers the extension sends', async () => {
    const res = await preflight(buildApp(), '/cards', 'POST', FIREFOX_ORIGIN)
    const allowed = res.headers.get('access-control-allow-headers')?.toLowerCase().split(',')
    // `authorization` is what makes the AUTHENTICATED routes work; without it the
    // browser refuses the real request even though the origin is allowed.
    expect(allowed).toContain('authorization')
    // `application/json` is not a CORS-safelisted Content-Type value, so it too
    // must be named explicitly.
    expect(allowed).toContain('content-type')
  })

  it('is cached, so Gecko does not pay two round trips per backend call', async () => {
    const res = await preflight(buildApp(), '/translate', 'POST', FIREFOX_ORIGIN)
    expect(Number(res.headers.get('access-control-max-age'))).toBeGreaterThan(0)
  })

  it('varies on Origin, so a shared cache cannot serve one extension another grant', async () => {
    const res = await preflight(buildApp(), '/translate', 'POST', FIREFOX_ORIGIN)
    expect(res.headers.get('vary')?.toLowerCase()).toContain('origin')
  })

  it('does NOT reach requireAuth — a browser sends no token on a preflight', async () => {
    // Driven through an app whose auth middleware throws 401 for everything. If
    // the preflight were routed rather than short-circuited, this would be 401 and
    // Firefox would never send a single authenticated request.
    const res = await preflight(buildApp(unauthorized), '/cards', 'GET', FIREFOX_ORIGIN)
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN)
  })

  it('grants nothing to a web page, so the preflight fails in the browser', async () => {
    const res = await preflight(buildApp(), '/cards', 'GET', 'https://evil.example')
    // No allow-origin header is the refusal. The browser blocks the real request
    // and the page's script never sees a byte of the response.
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })
})

// ──── the actual (non-preflight) request ──────────────────────────────────────

describe('the real request — authenticated routes, and why it is never `*`', () => {
  it('reflects the exact origin on an authenticated GET carrying a bearer token', async () => {
    const app = buildApp()
    const res = await app.request('/cards', {
      method: 'GET',
      headers: { Origin: FIREFOX_ORIGIN, Authorization: 'Bearer a.token.value' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN)
    // `*` is refused on both counts: a browser rejects it outright on a
    // credentialed request, and it would hand a read grant to every site online.
    expect(res.headers.get('access-control-allow-origin')).not.toBe('*')
  })

  it('does NOT claim Access-Control-Allow-Credentials — deliberate, not forgotten', async () => {
    // The bearer token is an ordinary header the extension sets itself, not a
    // browser-managed credential; no fetch in the extension uses
    // `credentials: 'include'`. Claiming the header would widen the grant past
    // anything we use. If this ever needs to flip, the origin rule must be
    // re-read first, because the two are only safe together.
    const res = await buildApp().request('/cards', {
      method: 'GET',
      headers: { Origin: FIREFOX_ORIGIN, Authorization: 'Bearer a.token.value' },
    })
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('gives a web page no allow-origin header on a real request either', async () => {
    const res = await buildApp().request('/cards', {
      method: 'GET',
      headers: { Origin: 'https://evil.example', Authorization: 'Bearer a.token.value' },
    })
    // The route still runs and still answers — CORS is not, and must not be
    // mistaken for, an authentication boundary. What the browser withholds is the
    // page's permission to READ this.
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('keeps the header on an ERROR response, so the extension can read the code', async () => {
    // The reason CORS is mounted first. Hono's `cors` writes allow-origin onto
    // `c.res` before `next()`, and `onError`'s `c.json()` inherits it. Mounted
    // after the routes, a 401 would come back header-less and Firefox would show
    // the user an opaque network failure instead of "your session expired".
    const res = await buildApp(unauthorized).request('/cards', {
      method: 'GET',
      headers: { Origin: FIREFOX_ORIGIN, Authorization: 'Bearer expired.token.value' },
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(res.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN)
  })

  it('keeps the header on a 400 raised inside a route handler', async () => {
    const res = await buildApp().request('/translate', {
      method: 'POST',
      headers: { Origin: FIREFOX_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonsense: true }),
    })
    expect(res.status).toBe(400)
    expect(res.headers.get('access-control-allow-origin')).toBe(FIREFOX_ORIGIN)
  })
})

// ──── Chrome, and everything else that never sends an Origin ──────────────────

describe('Chrome and non-browser callers are untouched', () => {
  // Chrome MV3 fetches from a service worker under `host_permissions`, which is
  // exempt from CORS: it sends no preflight and no Origin. Proven, not assumed —
  // a request with no Origin must come back byte-identical to before this change,
  // carrying no Access-Control-* header of any kind.
  it.each([
    ['/health', 'GET'],
    ['/cards', 'GET'],
    ['/profile', 'GET'],
  ])('%s (%s) with no Origin gets no CORS headers at all', async (path, method) => {
    const res = await buildApp().request(path, { method })
    expect(res.status).toBe(200)
    for (const [name] of res.headers) {
      expect(name.toLowerCase().startsWith('access-control-')).toBe(false)
    }
  })

  it('a POST with no Origin still succeeds and still returns its body', async () => {
    const res = await buildApp().request('/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('a Chrome extension origin is granted too, if one ever does send it', async () => {
    // Firefox is the reason this exists, but the rule is written on the scheme,
    // not on the engine — a Chrome extension PAGE (options/popup document) does
    // preflight, unlike the worker.
    const res = await preflight(buildApp(), '/translate', 'POST', CHROME_ORIGIN)
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(CHROME_ORIGIN)
  })

  it('the Stripe webhook is unchanged — a server sends no Origin and no preflight', async () => {
    const res = await buildApp().request('/webhooks/stripe', {
      method: 'POST',
      body: '{}',
    })
    // Whatever it answers (400 — no signature), it must carry no CORS grant and
    // must not have been diverted.
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(res.status).not.toBe(204)
  })
})
