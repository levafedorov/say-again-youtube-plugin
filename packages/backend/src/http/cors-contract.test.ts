// ---------------------------------------------------------------------------
// The cross-origin contract the browser extension depends on, driven through the
// WHOLE application (`createApp`), not through the CORS middleware in isolation.
//
// Written from the defect report and the acceptance criteria WITHOUT reading
// `http/middleware/cors.ts`, its own test, or the fix diff (DEV_RULES §13.6).
//
// Why the whole app and not the middleware: the measured defect was NOT a broken
// CORS implementation. It was
//
//     OPTIONS /translate -> 404 Not Found      (what Firefox sends first)
//     POST    /translate -> 200 OK             (what curl sent, which is why it looked fine)
//
// i.e. a router with no OPTIONS handler registered. A middleware exercised on its
// own bare Hono would have passed against the broken product, because the thing
// that was missing was the wiring. So every assertion here goes through
// `createApp(...)` over mocked collaborators — real router, real onError, real
// middleware order.
//
// The background to the criteria, for whoever reads this next: Chrome MV3 runs the
// background as a SERVICE WORKER, whose fetch under `host_permissions` is exempt
// from CORS and sends no preflight and no `Origin`. Firefox MV3 runs it as an EVENT
// PAGE with a real `moz-extension://<uuid>` origin, so it preflights everything.
// That is why the backend never needed CORS until Firefox, and why "Chrome is
// unaffected" is an explicit requirement rather than an assumption.
//
// NOT COVERED HERE, and where it is covered instead:
//   * That a real Firefox actually sends these preflights, and that its randomly
//     assigned per-installation UUID is accepted by the deployed backend — that is
//     a property of the browser and of the deploy, not of this app object. It
//     belongs to the manual Firefox load-and-sign-in check.
//   * Whether the DEPLOYED service (Cloudflare Worker in front of Cloud Run)
//     forwards OPTIONS at all rather than answering it itself. A proxy that
//     swallows preflights would reproduce the original symptom with this app
//     object entirely correct. Only a live curl against api.say-again.app can
//     prove that.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi } from 'vitest'
import type Stripe from 'stripe'
import { createApp } from '../app.js'
import { unauthenticated } from '../services/errors.js'
import type { TranslationService } from '../services/translation-service.js'
import type { IdentityProvider } from '../providers/identity-provider.js'
import type { CardsService } from '../services/cards-service.js'
import type { ProfilesService } from '../services/profiles-service.js'
import type { RateLimiter } from './middleware/rate-limit.js'
import type { MiddlewareHandler } from 'hono'
import type { Hono } from 'hono'

// --- the two shapes of real extension origin -------------------------------
// Firefox mints a fresh random UUID per INSTALLATION, so no fixed string can ever
// be right. Chrome's id differs per build/channel. Two different Firefox origins
// are used deliberately below to prove the rule is not pinned to one value.
const FIREFOX_ORIGIN = 'moz-extension://8f7c9a20-1a2b-4c3e-9b11-aabbccddeeff'
const FIREFOX_ORIGIN_OTHER_INSTALL = 'moz-extension://11112222-3333-4444-5555-666677778888'
const CHROME_ORIGIN = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai'

const ACAO = 'access-control-allow-origin'
const ACAH = 'access-control-allow-headers'
const ACAM = 'access-control-allow-methods'

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/**
 * `requireAuth` stand-in that behaves like the real boundary in the only way this
 * file cares about: no `Authorization` header -> 401. It records every call so a
 * test can assert that a PREFLIGHT never reached it (a preflight carries no
 * credentials by design; if auth runs ahead of CORS the browser gets a bare 401
 * and the real request is never sent).
 */
function makeRequireAuth() {
  const calls: string[] = []
  const middleware: MiddlewareHandler = async (c, next) => {
    calls.push(`${c.req.method} ${c.req.path}`)
    if (!c.req.header('authorization')) throw unauthenticated()
    c.set('userId', 'user-uuid-123')
    await next()
  }
  return { middleware, calls }
}

const FAKE_STRIPE_EVENT = { id: 'evt_1', type: 'checkout.session.completed' } as Stripe.Event

/** Records every request that reaches a throttled route and never refuses, so a test
 *  can ask what the limiter was asked to count rather than what it decided. */
function makeCountingRateLimiter() {
  const counted: string[] = []
  const limiter: RateLimiter = {
    middleware: (bucket) => async (c, next) => {
      counted.push(`${bucket} ${c.req.method}`)
      await next()
    },
  }
  return { limiter, counted }
}

function buildApp(requireAuth: MiddlewareHandler, rateLimit?: RateLimiter): Hono {
  return createApp({
    rateLimit,
    translationService: {
      translate: vi.fn(async () => 'перевод'),
    } as unknown as TranslationService,
    identityProvider: {
      signUp: vi.fn(async () => undefined),
      confirmEmail: vi.fn(),
      signIn: vi.fn(),
      refreshSession: vi.fn(),
      signOut: vi.fn(async () => {}),
      getGoogleAuthorizeUrl: vi.fn(),
      requestPasswordReset: vi.fn(),
      updatePassword: vi.fn(),
    } as unknown as IdentityProvider,
    cardsService: {
      list: vi.fn(async () => []),
      create: vi.fn(async () => {}),
      bulkCreate: vi.fn(async () => 0),
      delete: vi.fn(async () => {}),
      review: vi.fn(async () => {}),
    } as unknown as CardsService,
    profilesService: {
      mergeSettings: vi.fn(async () => {}),
      getProfile: vi.fn(async () => ({
        native_language: 'ru',
        hover_to_pause: false,
        subscription_status: 'free',
        card_limit: 100,
      })),
      updateProfile: vi.fn(async () => {}),
    } as unknown as ProfilesService,
    billingService: { createPortalSession: vi.fn(async () => ({ url: 'https://billing.example' })) },
    stripeWebhookVerifier: { constructEvent: vi.fn(() => FAKE_STRIPE_EVENT) },
    subscriptionService: { handleEvent: vi.fn(async () => {}) },
    requireAuth,
  })
}

function app(): Hono {
  return buildApp(makeRequireAuth().middleware)
}

/** A preflight exactly as a browser sends one: OPTIONS, an Origin, and the two
 *  `Access-Control-Request-*` headers describing the request it wants to make.
 *  Deliberately carries NO Authorization and NO body. */
function preflight(
  a: Hono,
  path: string,
  method: string,
  origin: string = FIREFOX_ORIGIN,
  requestHeaders = 'authorization,content-type',
) {
  return a.request(path, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': method,
      'access-control-request-headers': requestHeaders,
    },
  })
}

/**
 * Header-list membership, case-insensitively.
 *
 * `allowWildcard` is false for `Access-Control-Allow-Headers` on purpose. Per the
 * Fetch standard a `*` in that header does NOT cover `Authorization` — it is
 * special-cased and must be named explicitly. A server that answers `*` looks
 * permissive and still breaks every authenticated call, which is the exact class
 * of "looked fine, was dead" this whole fix is about.
 */
function listHas(value: string | null, token: string, allowWildcard = false): boolean {
  if (!value) return false
  const items = value.split(',').map((s) => s.trim().toLowerCase())
  if (allowWildcard && items.includes('*')) return true
  return items.includes(token.toLowerCase())
}

function varyHasOrigin(res: Response): boolean {
  return listHas(res.headers.get('vary'), 'origin')
}

// Every route the extension actually calls, derived from src/app.ts (the mounts)
// and from the extension's own call sites, not guessed:
//   translate -> lib/translation/request-translation.ts
//   auth/*    -> entrypoints/auth/App.vue, entrypoints/background.ts, lib/sync/refresh-api.ts
//   cards/*   -> lib/sync/cards-api.ts
//   profile/* -> lib/sync/profile-api.ts, lib/sync/merge-api.ts
//   billing   -> lib/sync/billing-api.ts
//   a/e       -> lib/analytics/drain.ts
const EXTENSION_ROUTES: ReadonlyArray<{ path: string; method: string }> = [
  { path: '/translate', method: 'POST' },
  { path: '/auth/signup', method: 'POST' },
  { path: '/auth/confirm-email', method: 'POST' },
  { path: '/auth/signin', method: 'POST' },
  { path: '/auth/refresh', method: 'POST' },
  { path: '/auth/oauth/google', method: 'POST' },
  { path: '/auth/password-reset', method: 'POST' },
  { path: '/auth/password-update', method: 'POST' },
  { path: '/auth/signout', method: 'POST' },
  { path: '/cards', method: 'GET' },
  { path: '/cards', method: 'POST' },
  { path: '/cards/bulk', method: 'POST' },
  { path: '/cards/a1b2c3d4-0000-4000-8000-000000000001/review', method: 'POST' },
  { path: '/cards/a1b2c3d4-0000-4000-8000-000000000001', method: 'DELETE' },
  { path: '/profile', method: 'GET' },
  { path: '/profile', method: 'PATCH' },
  { path: '/profile/merge', method: 'POST' },
  { path: '/billing/portal', method: 'POST' },
  { path: '/a/e', method: 'POST' },
  { path: '/a/uninstall', method: 'POST' },
]

// ---------------------------------------------------------------------------
// 1. The defect itself: the preflight must be ANSWERED, on every route
// ---------------------------------------------------------------------------

describe('a Firefox preflight is answered on every route the extension calls', () => {
  it.each(EXTENSION_ROUTES)(
    'OPTIONS $path (for $method) is answered, not 404',
    async ({ path, method }) => {
      const res = await preflight(app(), path, method)
      // The measured defect, stated as an assertion: this used to be 404.
      expect(res.status).not.toBe(404)
      expect([200, 204]).toContain(res.status)
    },
  )

  it.each(EXTENSION_ROUTES)(
    'the preflight for $method $path grants that origin, that method, and both headers the extension sends',
    async ({ path, method }) => {
      const res = await preflight(app(), path, method)
      expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
      expect(listHas(res.headers.get(ACAM), method, true)).toBe(true)
      // `authorization` must be named explicitly — `*` does not cover it (Fetch spec).
      expect(listHas(res.headers.get(ACAH), 'authorization')).toBe(true)
      expect(listHas(res.headers.get(ACAH), 'content-type', true)).toBe(true)
    },
  )

  it('grants every method the extension uses, in one preflight answer', async () => {
    const res = await preflight(app(), '/profile', 'PATCH')
    const allow = res.headers.get(ACAM)
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      expect(listHas(allow, method, true)).toBe(true)
    }
  })
})

describe('a preflight carries no credentials, and must not need any', () => {
  it('OPTIONS /cards succeeds WITHOUT an Authorization header', async () => {
    // If auth ran ahead of CORS the browser would get a 401 with no CORS headers,
    // read it as an opaque failure, and never send the real request at all — the
    // whole authenticated half of the extension would stay dead on Firefox even
    // with the preflight route registered.
    const res = await preflight(app(), '/cards', 'GET')
    expect([200, 204]).toContain(res.status)
    expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
  })

  it('a preflight does not spend the caller`s rate-limit budget', async () => {
    // Firefox turns every single call into TWO requests. If the preflight is counted
    // by the per-IP limiter, /translate's 30-per-minute becomes 15 on Firefox and 30
    // on Chrome — the learner hits "too many attempts" at half the intended pace, on
    // one browser only, with nothing in the logs saying why.
    const { limiter, counted } = makeCountingRateLimiter()
    const a = buildApp(makeRequireAuth().middleware, limiter)
    await preflight(a, '/translate', 'POST')
    await preflight(a, '/auth/signin', 'POST')
    expect(counted).toEqual([])

    // Control: the limiter really is wired in and really does count real requests —
    // otherwise the assertion above passes for the wrong reason.
    await a.request('/translate', {
      method: 'POST',
      headers: { origin: FIREFOX_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
    })
    expect(counted).toEqual(['translate POST'])
  })

  it('the auth middleware is never reached by a preflight', async () => {
    const auth = makeRequireAuth()
    const a = buildApp(auth.middleware)
    await preflight(a, '/cards', 'GET')
    await preflight(a, '/profile', 'PATCH')
    await preflight(a, '/billing/portal', 'POST')
    expect(auth.calls).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 2. Errors must stay READABLE
// ---------------------------------------------------------------------------

describe('error responses keep their CORS header so the extension can read the reason', () => {
  it('a 401 from an authenticated route still carries the grant', async () => {
    const res = await app().request('/profile', {
      method: 'GET',
      headers: { origin: FIREFOX_ORIGIN },
    })
    expect(res.status).toBe(401)
    // Without the header here the browser hides the status and the extension sees
    // a generic network failure instead of "your session expired" — it would never
    // know to refresh the token.
    expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
    expect((await res.json()).error.code).toBe('unauthenticated')
  })

  it('a 400 validation refusal still carries the grant', async () => {
    const res = await app().request('/translate', {
      method: 'POST',
      headers: { origin: FIREFOX_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ text: '', targetLang: 'ru' }),
    })
    expect(res.status).toBe(400)
    expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
  })

  it('an oversized body refused before the handler still carries the grant', async () => {
    // The body cap is mounted after CORS; this proves the ordering holds for a
    // middleware that rejects without ever reaching a route.
    const res = await app().request('/translate', {
      method: 'POST',
      headers: { origin: FIREFOX_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'a'.repeat(64 * 1024), targetLang: 'ru' }),
    })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
  })

  it('a 404 for an unknown path still carries the grant', async () => {
    const res = await app().request('/nope', {
      method: 'GET',
      headers: { origin: FIREFOX_ORIGIN },
    })
    expect(res.status).toBe(404)
    expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
  })
})

// ---------------------------------------------------------------------------
// 3. Who gets a grant, and who must not
// ---------------------------------------------------------------------------

describe('the allowed origin is a RULE, not a fixed string', () => {
  it('two different Firefox installations each get their own origin back', async () => {
    const a = app()
    const first = await preflight(a, '/translate', 'POST', FIREFOX_ORIGIN)
    const second = await preflight(a, '/translate', 'POST', FIREFOX_ORIGIN_OTHER_INSTALL)
    expect(first.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
    expect(second.headers.get(ACAO)).toBe(FIREFOX_ORIGIN_OTHER_INSTALL)
    // Firefox assigns the UUID per installation. If these were equal, the rule is
    // pinned to one machine and every other user is broken.
    expect(first.headers.get(ACAO)).not.toBe(second.headers.get(ACAO))
  })

  it('a Chrome extension origin is accepted too', async () => {
    const res = await preflight(app(), '/translate', 'POST', CHROME_ORIGIN)
    expect(res.headers.get(ACAO)).toBe(CHROME_ORIGIN)
  })

  it('never answers a blanket wildcard', async () => {
    // `*` would let any web page on the internet read the responses of a service
    // that answers with the user's cards and profile.
    for (const origin of [FIREFOX_ORIGIN, CHROME_ORIGIN, 'https://evil.example']) {
      const res = await preflight(app(), '/cards', 'GET', origin)
      expect(res.headers.get(ACAO)).not.toBe('*')
    }
  })
})

// Origins that must NEVER receive `Access-Control-Allow-Origin`. Every entry here
// is a way a naive prefix check or a loose regex says yes.
const REFUSED_ORIGINS: ReadonlyArray<[label: string, origin: string]> = [
  ['an ordinary web origin', 'https://evil.example'],
  ['the page the content script runs on', 'https://www.youtube.com'],
  ['a host that merely contains the scheme name', 'https://moz-extension.attacker.test'],
  ['a host whose label ends in the scheme name', 'https://x-chrome-extension.attacker.test'],
  // `moz-extension://evil.com@attacker.test` parses as userinfo `evil.com` on host
  // `attacker.test`. `startsWith('moz-extension://')` says yes; parsing says no.
  ['userinfo smuggled ahead of the real host', 'moz-extension://evil.com@attacker.test'],
  ['userinfo smuggled ahead of the real host (chrome)', 'chrome-extension://ok@attacker.test'],
  ['a scheme that merely starts with the real one', 'moz-extension-evil://8f7c9a20-1a2b'],
  ['a scheme with an extra letter', 'moz-extensionx://8f7c9a20-1a2b'],
  ['the scheme name buried in a path', 'https://evil.example/moz-extension://x'],
  ['a query string carrying the scheme name', 'https://evil.example/?o=moz-extension://x'],
  ['an http origin spelling the scheme in its port-less host', 'http://moz-extension'],
]

describe('an ordinary web origin is refused', () => {
  it.each(REFUSED_ORIGINS)('%s (%s) gets no grant on a preflight', async (_label, origin) => {
    const res = await preflight(app(), '/cards', 'GET', origin)
    expect(res.headers.get(ACAO)).toBeNull()
  })

  it.each(REFUSED_ORIGINS)('%s (%s) gets no grant on a real request', async (_label, origin) => {
    // The preflight is only half of it. If the real response carries the header
    // anyway, a cached or preflight-free (simple) request still leaks the body.
    const res = await app().request('/translate', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
    })
    expect(res.headers.get(ACAO)).toBeNull()
  })
})

// Strings that are not a serialized origin at all. A browser never sends these —
// a serialized origin is exactly `scheme://host[:port]`, with no path, no trailing
// slash, no credentials. Anything reaching the rule in this shape was hand-built by
// something that is not a browser, and the honest answer to all of it is "no".
const MALFORMED_ORIGINS: ReadonlyArray<[label: string, origin: string]> = [
  ['a trailing slash', `${FIREFOX_ORIGIN}/`],
  ['a path appended', `${FIREFOX_ORIGIN}/anything`],
  ['an empty host', 'moz-extension://'],
  ['no authority at all', 'moz-extension:8f7c9a20-1a2b'],
  ['a port glued onto the uuid', `${FIREFOX_ORIGIN}:8080`],
  ['two origins in one header value', `${FIREFOX_ORIGIN},https://evil.example`],
  ['whitespace splicing a second origin', `${FIREFOX_ORIGIN} https://evil.example`],
  ['the literal string null', 'null'],
  ['an empty string', ''],
]

describe('a string that is not a serialized origin is refused', () => {
  it.each(MALFORMED_ORIGINS)('%s (%s) gets no grant', async (_label, origin) => {
    const res = await preflight(app(), '/cards', 'GET', origin)
    expect(res.headers.get(ACAO)).toBeNull()
  })
})

describe('whatever is granted is echoed back byte-for-byte, never rewritten', () => {
  const ALL = [
    FIREFOX_ORIGIN,
    FIREFOX_ORIGIN_OTHER_INSTALL,
    CHROME_ORIGIN,
    ...REFUSED_ORIGINS.map(([, o]) => o),
    ...MALFORMED_ORIGINS.map(([, o]) => o),
    'MOZ-EXTENSION://8F7C9A20-1A2B-4C3E-9B11-AABBCCDDEEFF',
  ]
  it.each(ALL)('%s: the header is either absent or exactly the Origin sent', async (origin) => {
    // A rule that normalizes (lowercases, strips a slash) and then reflects the
    // NORMALIZED value is worse than useless: the browser compares the header to
    // its own origin byte-for-byte, so a rewritten value fails silently — and the
    // rewrite is exactly how a value that should have been refused sneaks into an
    // allow-list check under a different spelling than the one that is echoed.
    const res = await preflight(app(), '/cards', 'GET', origin)
    const granted = res.headers.get(ACAO)
    if (granted !== null) expect(granted).toBe(origin)
  })
})

// ---------------------------------------------------------------------------
// 4. Header injection
// ---------------------------------------------------------------------------

/** Deliver an Origin value that `Headers` itself refuses to hold, by proxying the
 *  Request. Nothing in the fetch stack can carry CR/LF, so this is a guard against
 *  a future implementation that writes headers by hand rather than a live threat. */
function requestWithRawOrigin(rawOrigin: string): Request {
  const real = new Request('http://localhost/cards', { method: 'OPTIONS' })
  const fakeHeaders = {
    get: (name: string) =>
      name.toLowerCase() === 'origin'
        ? rawOrigin
        : name.toLowerCase() === 'access-control-request-method'
          ? 'GET'
          : null,
    has: (name: string) => name.toLowerCase() === 'origin',
    forEach: () => {},
    entries: () => [['origin', rawOrigin]][Symbol.iterator](),
    [Symbol.iterator]: () => [['origin', rawOrigin]][Symbol.iterator](),
  }
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'headers') return fakeHeaders as unknown as Headers
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

describe('a hostile Origin is never spliced into the response headers', () => {
  it('control: the raw-origin harness really delivers an Origin to the app', async () => {
    // Without this, the three cases below could pass while proving nothing — a
    // proxy that failed to deliver the header would look exactly like a rule that
    // refused it. A well-formed origin coming back granted shows the value lands.
    const res = await app().fetch(requestWithRawOrigin(FIREFOX_ORIGIN))
    expect(res.headers.get(ACAO)).toBe(FIREFOX_ORIGIN)
  })

  it.each([
    ['CRLF plus a forged header', 'moz-extension://uuid\r\nX-Injected: yes'],
    ['a bare LF', 'moz-extension://uuid\nX-Injected: yes'],
    ['a NUL byte', 'moz-extension://uuid\u0000'],
  ])('%s', async (_label, rawOrigin) => {
    let res: Response
    try {
      res = await app().fetch(requestWithRawOrigin(rawOrigin))
    } catch {
      // Refusing to build the response at all is an acceptable answer — what must
      // never happen is a forged header reaching the client.
      return
    }
    expect(res.headers.get('x-injected')).toBeNull()
    const granted = res.headers.get(ACAO)
    if (granted !== null) {
      expect(granted).not.toMatch(/[\r\n\u0000]/)
    }
  })
})

// ---------------------------------------------------------------------------
// 5. Caching
// ---------------------------------------------------------------------------

describe('Vary: Origin', () => {
  it('is set on a preflight answer', async () => {
    expect(varyHasOrigin(await preflight(app(), '/translate', 'POST'))).toBe(true)
  })

  it('is set on a real response to an extension origin', async () => {
    const res = await app().request('/translate', {
      method: 'POST',
      headers: { origin: FIREFOX_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
    })
    expect(varyHasOrigin(res)).toBe(true)
  })

  it('is set on a response to a request with no Origin at all', async () => {
    // This is the one that actually bites. Chrome sends no Origin and gets no
    // grant; a shared cache that does not vary on Origin can then hand that
    // grant-less response to a Firefox caller — or hand Firefox's grant to
    // somebody else. Two long-cached routes here ship `Cache-Control: public`.
    const res = await app().request('/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
    })
    expect(varyHasOrigin(res)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 6. Chrome, and the server-to-server route, must be untouched
// ---------------------------------------------------------------------------

describe('a caller that sends no Origin is unaffected', () => {
  it('POST /translate without an Origin answers exactly as before, with no CORS header', async () => {
    const res = await app().request('/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ translation: 'перевод' })
    expect(res.headers.get(ACAO)).toBeNull()
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('the body is identical whether or not an extension Origin is present', async () => {
    const send = (headers: Record<string, string>) =>
      app().request('/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ text: 'hello', targetLang: 'ru' }),
      })
    const chrome = await send({})
    const firefox = await send({ origin: FIREFOX_ORIGIN })
    expect(chrome.status).toBe(firefox.status)
    expect(await chrome.json()).toEqual(await firefox.json())
  })

  it('an authenticated GET /cards with a token and no Origin still works', async () => {
    const res = await app().request('/cards', {
      method: 'GET',
      headers: { authorization: 'Bearer token' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get(ACAO)).toBeNull()
  })
})

describe('the Stripe webhook is server-to-server and stays that way', () => {
  it('POST /webhooks/stripe with no Origin answers 200 and carries no CORS grant', async () => {
    const res = await app().request('/webhooks/stripe', {
      method: 'POST',
      headers: { 'stripe-signature': 'sig-header' },
      body: '{"raw":"body"}',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ received: true })
    expect(res.headers.get(ACAO)).toBeNull()
  })

  it('a web origin claiming to be Stripe gets no grant', async () => {
    const res = await app().request('/webhooks/stripe', {
      method: 'POST',
      headers: { origin: 'https://stripe.com.attacker.test', 'stripe-signature': 'sig' },
      body: '{"raw":"body"}',
    })
    expect(res.headers.get(ACAO)).toBeNull()
  })
})
