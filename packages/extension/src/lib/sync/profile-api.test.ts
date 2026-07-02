import { describe, it, expect, vi } from 'vitest'
import { getProfile, updateProfile } from './profile-api'
import type { CardApiDeps } from './cards-api'
import type { GetProfileResponse, ProfileUpdateRequest } from '@say-again/shared'

const PROFILE: GetProfileResponse = {
  native_language: 'ru',
  hover_to_pause: true,
  subscription_status: 'free',
  card_limit: 100,
}

const SETTINGS: ProfileUpdateRequest = { native_language: 'en', hover_to_pause: false }

function makeDeps(fetchImpl: typeof globalThis.fetch): CardApiDeps {
  return { fetch: fetchImpl, baseUrl: 'https://api.example.com' }
}

function mockFetch(status: number, body: unknown): typeof globalThis.fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof globalThis.fetch
}

function throwingFetch(): typeof globalThis.fetch {
  return vi.fn(async () => { throw new Error('network down') }) as unknown as typeof globalThis.fetch
}

describe('getProfile', () => {
  it('returns { ok: true, profile } on 200 with a valid body', async () => {
    const result = await getProfile(makeDeps(mockFetch(200, PROFILE)), 'tok')
    expect(result).toEqual({ ok: true, profile: PROFILE })
  })

  it('GETs /profile with the Authorization header', async () => {
    const fetch = mockFetch(200, PROFILE)
    await getProfile(makeDeps(fetch), 'my-token')
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[0]).toBe('https://api.example.com/profile')
    expect(call[1]?.method).toBe('GET')
    expect(call[1]?.headers).toMatchObject({ Authorization: 'Bearer my-token' })
  })

  it('maps a malformed body to a NON-401 internal failure (no sign-out)', async () => {
    const result = await getProfile(makeDeps(mockFetch(200, { native_language: 'ru' })), 'tok')
    expect(result).toEqual({ ok: false, code: 'internal' })
  })

  it('maps 401 to unauthenticated (so the refresh wrapper can trigger)', async () => {
    const result = await getProfile(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })), 'tok',
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('maps 503 to service_unavailable', async () => {
    const result = await getProfile(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })), 'tok',
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a thrown fetch to network_error', async () => {
    const result = await getProfile(makeDeps(throwingFetch()), 'tok')
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })
})

describe('updateProfile', () => {
  it('returns { ok: true } on 200', async () => {
    const result = await updateProfile(makeDeps(mockFetch(200, { ok: true })), 'tok', SETTINGS)
    expect(result).toEqual({ ok: true })
  })

  it('PATCHes /profile with the two settings only', async () => {
    const fetch = mockFetch(200, { ok: true })
    await updateProfile(makeDeps(fetch), 'my-token', SETTINGS)
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[0]).toBe('https://api.example.com/profile')
    expect(call[1]?.method).toBe('PATCH')
    expect(call[1]?.headers).toMatchObject({ Authorization: 'Bearer my-token' })
    expect(JSON.parse(call[1]?.body as string)).toEqual({ native_language: 'en', hover_to_pause: false })
  })

  it('maps 503 to service_unavailable', async () => {
    const result = await updateProfile(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })), 'tok', SETTINGS,
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a thrown fetch to network_error', async () => {
    const result = await updateProfile(makeDeps(throwingFetch()), 'tok', SETTINGS)
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })
})
