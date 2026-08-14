// ---------------------------------------------------------------------------
// A8, the other half — WHY the check belongs at boot rather than in the review
// comments. This file measures the damage an unusable header name does when it
// is allowed to reach the request path, driven through the WHOLE application
// (`createApp`) so the asymmetry that makes it survive a deploy is visible.
//
// Written from the batch journal's acceptance (item 1, A8) without reading the
// implementation (DEV_RULES §13.6). The mechanism the acceptance names:
//
//   a name like `x sa client ip` reaches `Headers.get`, which throws a TypeError
//   → the single onError seam flattens it to `internal` 500 → every throttled
//     route (/auth/*, /translate, /a, /webhooks/stripe) answers 500
//   → /health carries no limiter, so it stays 200, the platform probe is happy,
//     and Cloud Run keeps the revision.
//
// A service that is 100% broken for users and green to its own health check is
// exactly the shape of failure this project refuses elsewhere. The fix is the
// load-time refusal asserted in `src/config/env.edge-pair.test.ts`; this file is
// the evidence that it is not cosmetic.
//
// Note the requests below carry the matching edge key. That is not decoration:
// in production our Worker stamps it on every request, so every real request is
// one that gets as far as reading the identity header — i.e. as far as the throw.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi } from 'vitest'
import type Stripe from 'stripe'
import type { Hono, MiddlewareHandler } from 'hono'
import { createApp } from '../app.js'
import * as rateLimitModule from './middleware/rate-limit.js'
import type { TranslationService } from '../services/translation-service.js'
import type { IdentityProvider } from '../providers/identity-provider.js'
import type { CardsService } from '../services/cards-service.js'
import type { ProfilesService } from '../services/profiles-service.js'

type TrustedPair = { header: string; secret: string }
type CreateRateLimiter = (deps?: {
  now?: () => number
  trusted?: TrustedPair
}) => rateLimitModule.RateLimiter
const createRateLimiter = rateLimitModule.createRateLimiter as unknown as CreateRateLimiter

const EDGE_KEY_HEADER = 'x-sa-edge-key'
const EDGE_SECRET = '5f2b9c1d8e4a7306b1c5d9e2f4a68b0c'
// The operator slip A8 names: spaces where the hyphens should be. It is a
// perfectly ordinary string and an illegal HTTP header name.
const UNUSABLE_HEADER_NAME = 'x sa client ip'

const FAKE_STRIPE_EVENT = { id: 'evt_1', type: 'checkout.session.completed' } as Stripe.Event

const permissiveAuth: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}

function buildApp(trusted: TrustedPair): Hono {
  return createApp({
    rateLimit: createRateLimiter({ now: () => 1000, trusted }),
    requireAuth: permissiveAuth,
    translationService: { translate: vi.fn(async () => 'перевод') } as unknown as TranslationService,
    identityProvider: {
      signUp: vi.fn(async () => undefined),
      confirmEmail: vi.fn(),
      signIn: vi.fn(async () => ({
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: 1,
        user: { id: 'u1', email: 'u@example.com' },
      })),
      refreshSession: vi.fn(),
      signOut: vi.fn(async () => {}),
      getGoogleAuthorizeUrl: vi.fn(),
      requestPasswordReset: vi.fn(async () => {}),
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
      getProfile: vi.fn(async () => ({})),
      updateProfile: vi.fn(async () => {}),
    } as unknown as ProfilesService,
    billingService: { createPortalSession: vi.fn(async () => ({ url: 'https://billing.example' })) },
    stripeWebhookVerifier: { constructEvent: vi.fn(() => FAKE_STRIPE_EVENT) },
    subscriptionService: { handleEvent: vi.fn(async () => {}) },
  })
}

/** Every request a real user's browser makes carries the edge key, because our
 *  Worker puts it there. */
const EDGE_HEADERS = {
  [EDGE_KEY_HEADER]: EDGE_SECRET,
  'content-type': 'application/json',
}

describe('A8 — an unusable header name that reaches the request path', () => {
  it('is a genuinely illegal HTTP header name, and reading it throws', () => {
    // The mechanism, stated once at the platform level: this is not our code
    // choosing to fail, it is the Fetch API refusing the name.
    expect(() => new Headers().get(UNUSABLE_HEADER_NAME)).toThrow(TypeError)
    expect(() => new Headers().get('x-sa-client-ip')).not.toThrow()
  })

  it('turns sign-in into a 500 for every user', async () => {
    const app = buildApp({ header: UNUSABLE_HEADER_NAME, secret: EDGE_SECRET })
    const res = await app.request('http://localhost/auth/signin', {
      method: 'POST',
      headers: EDGE_HEADERS,
      body: JSON.stringify({ email: 'u@example.com', password: 'password123' }),
    })
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('internal')
  })

  it('turns translation into a 500 for every user', async () => {
    const app = buildApp({ header: UNUSABLE_HEADER_NAME, secret: EDGE_SECRET })
    const res = await app.request('http://localhost/translate', {
      method: 'POST',
      headers: EDGE_HEADERS,
      body: JSON.stringify({ text: 'hello', targetLanguage: 'ru' }),
    })
    expect(res.status).toBe(500)
  })

  it('turns analytics ingest into a 500', async () => {
    const app = buildApp({ header: UNUSABLE_HEADER_NAME, secret: EDGE_SECRET })
    const res = await app.request('http://localhost/a/e', {
      method: 'POST',
      headers: EDGE_HEADERS,
      body: JSON.stringify({ events: [] }),
    })
    expect(res.status).toBe(500)
  })

  it('turns the Stripe webhook into a 500, so Stripe redelivers forever', async () => {
    const app = buildApp({ header: UNUSABLE_HEADER_NAME, secret: EDGE_SECRET })
    const res = await app.request('http://localhost/webhooks/stripe', {
      method: 'POST',
      headers: { ...EDGE_HEADERS, 'stripe-signature': 't=1,v1=abc' },
      body: JSON.stringify(FAKE_STRIPE_EVENT),
    })
    expect(res.status).toBe(500)
  })

  it('leaves /health answering 200 — which is why the broken revision survives', async () => {
    const app = buildApp({ header: UNUSABLE_HEADER_NAME, secret: EDGE_SECRET })
    const res = await app.request('http://localhost/health', { headers: EDGE_HEADERS })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })

  it('answers all of those normally once the header name is a legal one', async () => {
    // The control: the 500s above are caused by the NAME, not by the pair being
    // configured at all.
    const app = buildApp({ header: 'x-sa-client-ip', secret: EDGE_SECRET })
    const res = await app.request('http://localhost/auth/signin', {
      method: 'POST',
      headers: { ...EDGE_HEADERS, 'x-sa-client-ip': '203.0.113.7' },
      body: JSON.stringify({ email: 'u@example.com', password: 'password123' }),
    })
    expect(res.status).toBe(200)
  })
})
