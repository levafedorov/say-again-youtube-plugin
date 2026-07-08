import { describe, it, expect, vi } from 'vitest'
import { createPortalSession } from './billing-api'
import type { CardApiDeps } from './cards-api'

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

const PORTAL_URL = 'https://billing.stripe.com/session_123'

describe('createPortalSession', () => {
  it('AC2/AC13: returns { ok: true, url } on 200', async () => {
    const result = await createPortalSession(makeDeps(mockFetch(200, { url: PORTAL_URL })), 'tok')
    expect(result).toEqual({ ok: true, url: PORTAL_URL })
  })

  it('AC8: POSTs /billing/portal with the Authorization header + empty {} body', async () => {
    const fetch = mockFetch(200, { url: PORTAL_URL })
    await createPortalSession(makeDeps(fetch), 'my-token')
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[0]).toBe('https://api.example.com/billing/portal')
    expect(call[1]?.method).toBe('POST')
    expect(call[1]?.headers).toMatchObject({ Authorization: 'Bearer my-token' })
    expect(call[1]?.body).toBe('{}')
  })

  it('AC14: maps a 404 body to { ok: false, code: not_found }', async () => {
    const result = await createPortalSession(
      makeDeps(mockFetch(404, { error: { code: 'not_found' } })), 'tok',
    )
    expect(result).toEqual({ ok: false, code: 'not_found' })
  })

  it('maps 401 to unauthenticated (so the refresh wrapper can trigger)', async () => {
    const result = await createPortalSession(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })), 'tok',
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('maps 503 to service_unavailable', async () => {
    const result = await createPortalSession(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })), 'tok',
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a 200 without a url to a NON-401 internal failure (no broken tab)', async () => {
    const result = await createPortalSession(makeDeps(mockFetch(200, {})), 'tok')
    expect(result).toEqual({ ok: false, code: 'internal' })
  })

  it('maps a 200 with an EMPTY-string url to internal (no blank tab)', async () => {
    // '' IS a string, so a bare typeof guard would let it through and the worker
    // would open browser.tabs.create({ url: '' }) — a blank tab.
    const result = await createPortalSession(makeDeps(mockFetch(200, { url: '' })), 'tok')
    expect(result).toEqual({ ok: false, code: 'internal' })
  })

  it('maps a thrown fetch to network_error', async () => {
    const result = await createPortalSession(makeDeps(throwingFetch()), 'tok')
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })
})
