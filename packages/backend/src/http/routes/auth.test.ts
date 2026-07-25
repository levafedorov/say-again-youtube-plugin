import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createApp } from '../../app.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { TranslationService } from '../../services/translation-service.js'
import type { AuthSession } from '@say-again/shared'
import { unauthenticated, serviceUnavailable, validationFailed } from '../../services/errors.js'
import type { MiddlewareHandler } from 'hono'

const MOCK_SESSION: AuthSession = {
  accessToken: 'access-token-xyz',
  refreshToken: 'refresh-token-xyz',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  user: { id: 'user-uuid-123', email: 'test@example.com' },
}

const MOCK_GOOGLE_URL = 'https://accounts.google.com/o/oauth2/auth?mock=1'

function makeProvider(overrides: Partial<IdentityProvider> = {}): IdentityProvider {
  return {
    signUp: vi.fn(async () => {}),
    confirmEmail: vi.fn(async () => MOCK_SESSION),
    signIn: vi.fn(async () => MOCK_SESSION),
    refreshSession: vi.fn(async () => MOCK_SESSION),
    signOut: vi.fn(async () => {}),
    getGoogleAuthorizeUrl: vi.fn(async () => MOCK_GOOGLE_URL),
    requestPasswordReset: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    ...overrides,
  }
}

const mockTranslationService = {
  translate: vi.fn(),
} as unknown as TranslationService

// Stub CardsService — not under test in this file (AC14).
const mockCardsService = {
  list: vi.fn(async () => []),
  create: vi.fn(async () => {}),
  bulkCreate: vi.fn(async () => {}),
  delete: vi.fn(async () => {}),
  review: vi.fn(async () => {}),
}

// Stub ProfilesService — not under test in this file (AC14, grown AppDeps).
const mockProfilesService = {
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
const mockStripeWebhookVerifier = { constructEvent: vi.fn() }
const mockSubscriptionService = { handleEvent: vi.fn(async () => {}) }
const mockBillingService = { createPortalSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/test' })) }

// Middleware that passes through as authenticated (sets userId on context).
const authorizedMiddleware: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}

// Middleware that rejects with unauthenticated.
const unauthorizedMiddleware: MiddlewareHandler = async () => {
  throw unauthenticated()
}

function buildApp(provider: IdentityProvider, requireAuth: MiddlewareHandler = authorizedMiddleware) {
  return createApp({
    translationService: mockTranslationService,
    identityProvider: provider,
    cardsService: mockCardsService,
    profilesService: mockProfilesService,
    billingService: mockBillingService,
    stripeWebhookVerifier: mockStripeWebhookVerifier,
    subscriptionService: mockSubscriptionService,
    requireAuth,
  })
}

function postJson(app: ReturnType<typeof buildApp>, path: string, body: unknown, headers?: Record<string, string>) {
  return app.request(`/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

describe('POST /auth/signup (AC1)', () => {
  it('calls provider.signUp and returns { ok: true }', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/signup', {
      email: 'user@example.com',
      password: 'password123',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(provider.signUp).toHaveBeenCalledWith('user@example.com', 'password123')
  })

  it('returns 400 validation_failed for invalid email', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/signup', {
      email: 'not-an-email',
      password: 'password123',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(provider.signUp).not.toHaveBeenCalled()
  })

  it('returns 400 validation_failed for short password (AC9)', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/signup', {
      email: 'user@example.com',
      password: 'short',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 for malformed JSON body (AC9)', async () => {
    const app = buildApp(makeProvider())
    const res = await app.request('/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })
})

describe('POST /auth/confirm-email (AC2)', () => {
  it('returns AuthSession on valid code', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/confirm-email', {
      email: 'user@example.com',
      code: '123456',
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.accessToken).toBe('access-token-xyz')
    expect(body.user.id).toBe('user-uuid-123')
    expect(provider.confirmEmail).toHaveBeenCalledWith('user@example.com', '123456')
  })

  it('returns 400 for non-6-digit code', async () => {
    const res = await postJson(buildApp(makeProvider()), '/confirm-email', {
      email: 'user@example.com',
      code: '12345',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 for letter code', async () => {
    const res = await postJson(buildApp(makeProvider()), '/confirm-email', {
      email: 'user@example.com',
      code: 'abcdef',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })
})

describe('POST /auth/signin', () => {
  it('AC4: returns AuthSession on successful sign-in', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/signin', {
      email: 'user@example.com',
      password: 'password123',
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.accessToken).toBe('access-token-xyz')
    expect(provider.signIn).toHaveBeenCalledWith('user@example.com', 'password123')
  })

  it('AC3: unconfirmed account → provider throws unauthenticated → 401', async () => {
    const provider = makeProvider({
      signIn: vi.fn(async () => {
        throw unauthenticated('Invalid credentials or unconfirmed email.')
      }),
    })
    const res = await postJson(buildApp(provider), '/signin', {
      email: 'unconfirmed@example.com',
      password: 'password123',
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
  })

  it('AC7: response never leaks internal details', async () => {
    const provider = makeProvider({
      signIn: vi.fn(async () => {
        throw unauthenticated('Invalid credentials or unconfirmed email.')
      }),
    })
    const res = await postJson(buildApp(provider), '/signin', {
      email: 'user@example.com',
      password: 'password123',
    })
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['error'])
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message'])
  })

  it('provider outage → 503 service_unavailable', async () => {
    const provider = makeProvider({
      signIn: vi.fn(async () => {
        throw serviceUnavailable('Sign-in is temporarily unavailable.')
      }),
    })
    const res = await postJson(buildApp(provider), '/signin', {
      email: 'user@example.com',
      password: 'password123',
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

describe('POST /auth/signout (AC7, AC10)', () => {
  it('without Bearer token → 401 unauthenticated', async () => {
    const provider = makeProvider()
    const app = buildApp(provider, unauthorizedMiddleware)
    const res = await app.request('/auth/signout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(provider.signOut).not.toHaveBeenCalled()
  })

  it('with valid Bearer token → calls provider.signOut and returns { ok: true }', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider, authorizedMiddleware), '/signout', {}, {
      Authorization: 'Bearer access-token-xyz',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(provider.signOut).toHaveBeenCalledWith('access-token-xyz')
  })
})

describe('POST /auth/refresh (Story 3.6 AC5, AC8, AC9, AC11)', () => {
  it('AC5: returns a fresh AuthSession when provider.refreshSession resolves', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/refresh', { refreshToken: 'refresh-token-xyz' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.accessToken).toBe('access-token-xyz')
    expect(body.refreshToken).toBe('refresh-token-xyz')
    expect(provider.refreshSession).toHaveBeenCalledWith('refresh-token-xyz')
  })

  it('AC11: is publicly accessible — no auth header required', async () => {
    // Even under a middleware that would reject any Authorization, /refresh works:
    // the access token is expired at refresh time, so it must not be gated.
    const app = buildApp(makeProvider(), unauthorizedMiddleware)
    const res = await app.request('/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: 'refresh-token-xyz' }),
    })
    expect(res.status).toBe(200)
  })

  it('returns 400 validation_failed for a missing refreshToken', async () => {
    const res = await postJson(buildApp(makeProvider()), '/refresh', {})
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for an empty refreshToken', async () => {
    const res = await postJson(buildApp(makeProvider()), '/refresh', { refreshToken: '' })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('AC9: rejected refresh token → provider throws unauthenticated → 401', async () => {
    const provider = makeProvider({
      refreshSession: vi.fn(async () => {
        throw unauthenticated('Session expired. Please sign in again.')
      }),
    })
    const res = await postJson(buildApp(provider), '/refresh', { refreshToken: 'revoked' })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
  })

  it('AC8: Auth outage → provider throws serviceUnavailable → 503', async () => {
    const provider = makeProvider({
      refreshSession: vi.fn(async () => {
        throw serviceUnavailable('Session refresh is temporarily unavailable.')
      }),
    })
    const res = await postJson(buildApp(provider), '/refresh', { refreshToken: 'refresh-token-xyz' })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

describe('POST /auth/oauth/google (AC1, AC11)', () => {
  it('returns { url } for a valid redirectTo', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/oauth/google', {
      redirectTo: 'https://abcdefg.chromiumapp.org/',
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.url).toBe(MOCK_GOOGLE_URL)
    expect(provider.getGoogleAuthorizeUrl).toHaveBeenCalledWith('https://abcdefg.chromiumapp.org/')
  })

  it('is publicly accessible — no auth header required', async () => {
    const provider = makeProvider()
    const app = buildApp(provider, unauthorizedMiddleware)
    const res = await app.request('/auth/oauth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirectTo: 'https://abcdefg.chromiumapp.org/' }),
    })
    expect(res.status).toBe(200)
  })

  it('returns 400 validation_failed for missing redirectTo', async () => {
    const res = await postJson(buildApp(makeProvider()), '/oauth/google', {})
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for non-URL redirectTo', async () => {
    const res = await postJson(buildApp(makeProvider()), '/oauth/google', {
      redirectTo: 'not-a-url',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for a valid URL with a non-extension origin', async () => {
    const res = await postJson(buildApp(makeProvider()), '/oauth/google', {
      redirectTo: 'https://evil.example.com/callback',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 503 service_unavailable when provider throws', async () => {
    const provider = makeProvider({
      getGoogleAuthorizeUrl: vi.fn(async () => {
        throw serviceUnavailable('Google sign-in is temporarily unavailable.')
      }),
    })
    const res = await postJson(buildApp(provider), '/oauth/google', {
      redirectTo: 'https://abcdefg.chromiumapp.org/',
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

describe('Error shape contract (AC9)', () => {
  it('all error responses use { error: { code, message } } shape', async () => {
    const res = await postJson(buildApp(makeProvider()), '/signin', {
      email: 'bad',
      password: 'short',
    })
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['error'])
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message'])
  })
})

describe('POST /auth/password-reset (AC2, AC8, AC9, AC10)', () => {
  it('returns { ok: true } for a valid email and calls provider.requestPasswordReset', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/password-reset', { email: 'user@example.com' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(provider.requestPasswordReset).toHaveBeenCalledWith('user@example.com')
  })

  it('is publicly accessible — no auth header required', async () => {
    const app = buildApp(makeProvider(), unauthorizedMiddleware)
    const res = await app.request('/auth/password-reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com' }),
    })
    expect(res.status).toBe(200)
  })

  it('returns 400 validation_failed for missing email', async () => {
    const res = await postJson(buildApp(makeProvider()), '/password-reset', {})
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for invalid email', async () => {
    const res = await postJson(buildApp(makeProvider()), '/password-reset', { email: 'not-an-email' })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 503 when provider throws serviceUnavailable', async () => {
    const provider = makeProvider({
      requestPasswordReset: vi.fn(async () => {
        throw serviceUnavailable('Password reset is temporarily unavailable.')
      }),
    })
    const res = await postJson(buildApp(provider), '/password-reset', { email: 'user@example.com' })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

describe('POST /auth/password-update (AC3, AC5, AC8, AC9)', () => {
  it('returns { ok: true } on success and calls provider.updatePassword with correct args', async () => {
    const provider = makeProvider()
    const res = await postJson(buildApp(provider), '/password-update', {
      email: 'user@example.com',
      code: '123456',
      newPassword: 'newpass1',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(provider.updatePassword).toHaveBeenCalledWith('user@example.com', '123456', 'newpass1')
  })

  it('is publicly accessible — no auth header required', async () => {
    const app = buildApp(makeProvider(), unauthorizedMiddleware)
    const res = await app.request('/auth/password-update', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com', code: '123456', newPassword: 'newpass1' }),
    })
    expect(res.status).toBe(200)
  })

  it('returns 400 validation_failed for missing newPassword', async () => {
    const res = await postJson(buildApp(makeProvider()), '/password-update', {
      email: 'user@example.com',
      code: '123456',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for short newPassword (less than 8 chars)', async () => {
    const res = await postJson(buildApp(makeProvider()), '/password-update', {
      email: 'user@example.com',
      code: '123456',
      newPassword: 'short',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for non-6-digit code', async () => {
    const res = await postJson(buildApp(makeProvider()), '/password-update', {
      email: 'user@example.com',
      code: '12345',
      newPassword: 'newpass1',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 400 validation_failed for letter code', async () => {
    const res = await postJson(buildApp(makeProvider()), '/password-update', {
      email: 'user@example.com',
      code: 'abcdef',
      newPassword: 'newpass1',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('AC5: returns 401 unauthenticated when provider throws unauthenticated (bad/expired code)', async () => {
    const provider = makeProvider({
      updatePassword: vi.fn(async () => {
        throw unauthenticated('Invalid or expired code.')
      }),
    })
    const res = await postJson(buildApp(provider), '/password-update', {
      email: 'user@example.com',
      code: '999999',
      newPassword: 'newpass1',
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
  })

  it('returns 400 validation_failed when provider throws validationFailed (same password)', async () => {
    const provider = makeProvider({
      updatePassword: vi.fn(async () => {
        throw validationFailed('New password must differ from the current password.')
      }),
    })
    const res = await postJson(buildApp(provider), '/password-update', {
      email: 'user@example.com',
      code: '123456',
      newPassword: 'newpass1',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
  })

  it('returns 503 when provider throws serviceUnavailable', async () => {
    const provider = makeProvider({
      updatePassword: vi.fn(async () => {
        throw serviceUnavailable('Password update is temporarily unavailable.')
      }),
    })
    const res = await postJson(buildApp(provider), '/password-update', {
      email: 'user@example.com',
      code: '123456',
      newPassword: 'newpass1',
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})
