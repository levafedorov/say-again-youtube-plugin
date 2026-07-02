import { describe, it, expect, vi } from 'vitest'
import { refreshSession } from './refresh-api'
import type { CardApiDeps } from './cards-api'
import type { AuthSession } from '@say-again/shared'

const NEW_SESSION: AuthSession = {
  accessToken: 'new-access',
  refreshToken: 'new-refresh',
  expiresAt: 2,
  user: { id: 'u1', email: 'u@example.com' },
}

function mockFetch(status: number, body: unknown): typeof globalThis.fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof globalThis.fetch
}

function makeDeps(fetch: typeof globalThis.fetch): CardApiDeps {
  return { fetch, baseUrl: 'http://localhost:3000' }
}

describe('refreshSession', () => {
  it('returns { ok: true, session } and posts the refresh token (AC5/AC11)', async () => {
    const fetch = mockFetch(200, NEW_SESSION)
    const result = await refreshSession(makeDeps(fetch), 'old-refresh')
    expect(result).toEqual({ ok: true, session: NEW_SESSION })
    const [, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ refreshToken: 'old-refresh' })
  })

  it('maps a 401 to unauthenticated (definitive reject → AC9)', async () => {
    const result = await refreshSession(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })),
      'revoked',
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('maps a 503 to service_unavailable (outage → AC8, no sign-out)', async () => {
    const result = await refreshSession(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })),
      'old-refresh',
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a non-401 error (e.g. internal) to service_unavailable (no sign-out)', async () => {
    const result = await refreshSession(
      makeDeps(mockFetch(500, { error: { code: 'internal' } })),
      'old-refresh',
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a 400 validation_failed to unauthenticated (definitive reject, no infinite loop)', async () => {
    const result = await refreshSession(
      makeDeps(mockFetch(400, { error: { code: 'validation_failed' } })),
      'malformed',
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('maps a thrown fetch to network_error (outage → AC8)', async () => {
    const fetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof globalThis.fetch
    const result = await refreshSession(makeDeps(fetch), 'old-refresh')
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })
})
