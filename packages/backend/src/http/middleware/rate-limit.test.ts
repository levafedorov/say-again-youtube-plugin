import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { createRateLimiter } from './rate-limit.js'
import { errorHandler } from '../error-handler.js'
import { createAuthRoute, AUTH_RATE_LIMITS } from '../routes/auth.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { AuthSession } from '@say-again/shared'

// A tiny app that mounts the limiter on one route, with an injectable clock so the
// window logic is tested without real time. errorHandler maps the thrown
// rate_limited DomainError to 429 { error: { code, message } }.
function buildApp(now: () => number, limit: number, windowMs: number) {
  const app = new Hono()
  app.onError(errorHandler)
  const limiter = createRateLimiter({ now })
  app.post('/x', limiter.middleware('test', { limit, windowMs }), (c) => c.json({ ok: true }))
  return app
}

function req(ip: string) {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip },
  })
}

describe('createRateLimiter', () => {
  it('allows requests up to the limit, then returns 429 rate_limited', async () => {
    let clock = 1000
    const app = buildApp(() => clock, 3, 60_000)

    for (let i = 0; i < 3; i++) {
      const res = await app.request(req('1.1.1.1'))
      expect(res.status).toBe(200)
    }
    const blocked = await app.request(req('1.1.1.1'))
    expect(blocked.status).toBe(429)
    const body = await blocked.json()
    expect(body.error.code).toBe('rate_limited')
    expect(typeof body.error.message).toBe('string')
  })

  it('counts each client IP independently (X-Forwarded-For)', async () => {
    let clock = 1000
    const app = buildApp(() => clock, 2, 60_000)

    expect((await app.request(req('1.1.1.1'))).status).toBe(200)
    expect((await app.request(req('1.1.1.1'))).status).toBe(200)
    expect((await app.request(req('1.1.1.1'))).status).toBe(429)
    // A different IP has its own fresh window.
    expect((await app.request(req('2.2.2.2'))).status).toBe(200)
    expect((await app.request(req('2.2.2.2'))).status).toBe(200)
    expect((await app.request(req('2.2.2.2'))).status).toBe(429)
  })

  it('resets the window after windowMs elapses', async () => {
    let clock = 1000
    const app = buildApp(() => clock, 1, 60_000)

    expect((await app.request(req('1.1.1.1'))).status).toBe(200)
    expect((await app.request(req('1.1.1.1'))).status).toBe(429)
    // Advance past the window — the counter resets.
    clock += 60_001
    expect((await app.request(req('1.1.1.1'))).status).toBe(200)
  })

  it('uses only the FIRST X-Forwarded-For hop as the client key', async () => {
    let clock = 1000
    const app = buildApp(() => clock, 1, 60_000)
    const proxied = (client: string) =>
      new Request('http://localhost/x', {
        method: 'POST',
        headers: { 'x-forwarded-for': `${client}, 10.0.0.1, 10.0.0.2` },
      })
    expect((await app.request(proxied('9.9.9.9'))).status).toBe(200)
    expect((await app.request(proxied('9.9.9.9'))).status).toBe(429)
  })

  it('keeps separate buckets independent for the same client', async () => {
    let clock = 1000
    const limiter = createRateLimiter({ now: () => clock })
    const app = new Hono()
    app.onError(errorHandler)
    app.post('/a', limiter.middleware('a', { limit: 1, windowMs: 60_000 }), (c) => c.json({ ok: true }))
    app.post('/b', limiter.middleware('b', { limit: 1, windowMs: 60_000 }), (c) => c.json({ ok: true }))

    const post = (path: string) =>
      app.request(new Request(`http://localhost${path}`, { method: 'POST', headers: { 'x-forwarded-for': '1.1.1.1' } }))

    expect((await post('/a')).status).toBe(200)
    expect((await post('/a')).status).toBe(429)
    // Same IP, different bucket → not affected by /a's exhausted window.
    expect((await post('/b')).status).toBe(200)
  })
})

describe('createAuthRoute — rate limiting wired to a real route', () => {
  const fakeProvider = {
    signIn: async (): Promise<AuthSession> => ({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 1,
      user: { id: 'u1', email: 'u@example.com' },
    }),
  } as unknown as IdentityProvider

  const noAuth: MiddlewareHandler = async (_c, next) => { await next() }

  it('applies AUTH_RATE_LIMITS.signin: 429 after the configured limit', async () => {
    let clock = 1000
    const limiter = createRateLimiter({ now: () => clock })
    const app = new Hono()
    app.onError(errorHandler)
    app.route('/auth', createAuthRoute(fakeProvider, noAuth, limiter))

    const signin = () =>
      app.request(
        new Request('http://localhost/auth/signin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.1.1.1' },
          body: JSON.stringify({ email: 'u@example.com', password: 'password123' }),
        }),
      )

    for (let i = 0; i < AUTH_RATE_LIMITS.signin.limit; i++) {
      expect((await signin()).status).toBe(200)
    }
    const blocked = await signin()
    expect(blocked.status).toBe(429)
    expect((await blocked.json()).error.code).toBe('rate_limited')
  })

  it('does not rate-limit when no limiter is injected (unit-test path)', async () => {
    const app = new Hono()
    app.onError(errorHandler)
    app.route('/auth', createAuthRoute(fakeProvider, noAuth))

    const signin = () =>
      app.request(
        new Request('http://localhost/auth/signin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.1.1.1' },
          body: JSON.stringify({ email: 'u@example.com', password: 'password123' }),
        }),
      )

    // Well beyond any policy limit — all succeed because no limiter is wired.
    for (let i = 0; i < AUTH_RATE_LIMITS.signin.limit + 5; i++) {
      expect((await signin()).status).toBe(200)
    }
  })
})
