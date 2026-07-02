import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { createProfileRoute } from './profile.js'
import { errorHandler } from '../error-handler.js'
import { unauthenticated, serviceUnavailable } from '../../services/errors.js'
import type { ProfilesService } from '../../services/profiles-service.js'
import type { MiddlewareHandler } from 'hono'

const authorizedMiddleware: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}
const unauthorizedMiddleware: MiddlewareHandler = async () => {
  throw unauthenticated()
}

function makeProfilesService(overrides: Partial<ProfilesService> = {}): ProfilesService {
  return {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(async () => ({
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'free',
      card_limit: 100,
    })),
    updateProfile: vi.fn(async () => {}),
    ...overrides,
  }
}

// Mount the route on a bare app carrying the same onError seam createApp uses,
// so the domain-error → { error: { code, message } } mapping is exercised.
function buildApp(service: ProfilesService, requireAuth: MiddlewareHandler = authorizedMiddleware) {
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/profile', createProfileRoute(service, requireAuth))
  return app
}

describe('POST /profile/merge (AC5/AC8/AC9/AC10)', () => {
  it('merges settings, returns { ok: true }, passes userId from auth (AC5)', async () => {
    const service = makeProfilesService()
    const body = { native_language: 'ru', hover_to_pause: true }
    const res = await buildApp(service).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(service.mergeSettings).toHaveBeenCalledWith('user-uuid-123', body)
  })

  it('accepts an empty body (all fields optional)', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(200)
    expect(service.mergeSettings).toHaveBeenCalledWith('user-uuid-123', {})
  })

  it('accepts a null native_language (unset local field)', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ native_language: null }),
    })
    expect(res.status).toBe(200)
    expect(service.mergeSettings).toHaveBeenCalledWith('user-uuid-123', { native_language: null })
  })

  it('returns 400 validation_failed for a bad field type', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hover_to_pause: 'yes' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.mergeSettings).not.toHaveBeenCalled()
  })

  it('returns 400 for malformed JSON', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.mergeSettings).not.toHaveBeenCalled()
  })

  it('returns 401 without auth (AC9)', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ native_language: 'ru' }),
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.mergeSettings).not.toHaveBeenCalled()
  })

  it('returns 503 when service throws serviceUnavailable (AC8)', async () => {
    const service = makeProfilesService({
      mergeSettings: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ native_language: 'ru' }),
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

describe('GET /profile (AC1/AC6/AC8/AC10)', () => {
  it('returns 200 + the GetProfileResponse for the authed caller (AC1/AC10)', async () => {
    const service = makeProfilesService({
      getProfile: vi.fn(async () => ({
        native_language: 'ru',
        hover_to_pause: true,
        subscription_status: 'active',
        card_limit: null,
      })),
    })
    const res = await buildApp(service).request('/profile', { method: 'GET' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'active',
      card_limit: null,
    })
    expect(service.getProfile).toHaveBeenCalledWith('user-uuid-123')
  })

  it('returns 401 without auth (AC6)', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/profile', {
      method: 'GET',
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.getProfile).not.toHaveBeenCalled()
  })

  it('returns 503 when the service throws serviceUnavailable (AC8-class)', async () => {
    const service = makeProfilesService({
      getProfile: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/profile', { method: 'GET' })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})

describe('PATCH /profile (AC3/AC5/AC6/AC11)', () => {
  it('returns 200 { ok: true } and passes userId from auth + the parsed body (AC3/AC6)', async () => {
    const service = makeProfilesService()
    const body = { native_language: 'en', hover_to_pause: false }
    const res = await buildApp(service).request('/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(service.updateProfile).toHaveBeenCalledWith('user-uuid-123', body)
  })

  it('drops a client-supplied subscription_status — schema strips it (AC5/AC11)', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service).request('/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subscription_status: 'active', hover_to_pause: true }),
    })
    expect(res.status).toBe(200)
    expect(service.updateProfile).toHaveBeenCalledWith('user-uuid-123', { hover_to_pause: true })
  })

  it('returns 400 validation_failed for a bad field type', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service).request('/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hover_to_pause: 'yes' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('validation_failed')
    expect(service.updateProfile).not.toHaveBeenCalled()
  })

  it('returns 401 without auth (AC6)', async () => {
    const service = makeProfilesService()
    const res = await buildApp(service, unauthorizedMiddleware).request('/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hover_to_pause: true }),
    })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('unauthenticated')
    expect(service.updateProfile).not.toHaveBeenCalled()
  })

  it('returns 503 when the service throws serviceUnavailable (AC8-class)', async () => {
    const service = makeProfilesService({
      updateProfile: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const res = await buildApp(service).request('/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hover_to_pause: true }),
    })
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })
})
