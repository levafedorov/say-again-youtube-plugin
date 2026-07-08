import { describe, it, expect, vi } from 'vitest'
import { postCard, deleteCard, listCards, parseErrorCode } from './cards-api'
import type { CardApiDeps } from './cards-api'
import type { Card } from '@say-again/shared'

const CARD: Card = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  platform: 'youtube',
  video_id: 'v1',
  video_title: 'Test Video',
  video_url: 'https://youtube.com/v1',
  phrase_text: 'hello world',
  timestamp_seconds: 10,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
}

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

// ──── postCard ────────────────────────────────────────────────────────────────

describe('postCard', () => {
  it('returns { ok: true } on 200 (AC2)', async () => {
    const result = await postCard(makeDeps(mockFetch(200, { ok: true })), 'tok', CARD)
    expect(result).toEqual({ ok: true })
  })

  it('sends Authorization header and card body', async () => {
    const fetch = mockFetch(200, { ok: true })
    await postCard(makeDeps(fetch), 'my-token', CARD)
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[1]?.headers).toMatchObject({ Authorization: 'Bearer my-token' })
    expect(JSON.parse(call[1]?.body as string)).toMatchObject({ id: CARD.id })
  })

  it('returns 401 code on unauthenticated response', async () => {
    const result = await postCard(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })),
      'tok',
      CARD,
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('returns service_unavailable on 503', async () => {
    const result = await postCard(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })),
      'tok',
      CARD,
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('returns network_error on fetch throw (AC6)', async () => {
    const fetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof globalThis.fetch
    const result = await postCard(makeDeps(fetch), 'tok', CARD)
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })

  it('returns limit_reached on 403 backstop response (Story 4.2, AC6/AC14)', async () => {
    const result = await postCard(
      makeDeps(mockFetch(403, { error: { code: 'limit_reached' } })),
      'tok',
      CARD,
    )
    expect(result).toEqual({ ok: false, code: 'limit_reached' })
  })
})

// ──── parseErrorCode (Story 4.2) ───────────────────────────────────────────────

describe('parseErrorCode', () => {
  it('recognizes limit_reached instead of collapsing it to internal (AC14)', () => {
    expect(parseErrorCode({ error: { code: 'limit_reached' } })).toBe('limit_reached')
  })

  it('still collapses unknown codes to internal', () => {
    expect(parseErrorCode({ error: { code: 'totally_unknown' } })).toBe('internal')
    expect(parseErrorCode({})).toBe('internal')
  })
})

// ──── deleteCard ──────────────────────────────────────────────────────────────

describe('deleteCard', () => {
  it('returns { ok: true } on 200 (AC3)', async () => {
    const result = await deleteCard(makeDeps(mockFetch(200, { ok: true })), 'tok', CARD.id)
    expect(result).toEqual({ ok: true })
  })

  it('encodes card id in the URL', async () => {
    const fetch = mockFetch(200, { ok: true })
    await deleteCard(makeDeps(fetch), 'tok', 'some/id')
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[0]).toContain('some%2Fid')
  })

  it('returns network_error on fetch throw', async () => {
    const fetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof globalThis.fetch
    const result = await deleteCard(makeDeps(fetch), 'tok', CARD.id)
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })

  it('returns unauthenticated on 401', async () => {
    const result = await deleteCard(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })),
      'tok',
      CARD.id,
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })
})

// ──── listCards ───────────────────────────────────────────────────────────────

describe('listCards', () => {
  it('returns { ok: true, cards } on success (AC7)', async () => {
    const result = await listCards(makeDeps(mockFetch(200, [CARD])), 'tok')
    expect(result).toEqual({ ok: true, cards: [CARD] })
  })

  it('exposes `unauthenticated` on 401 so the refresh wrapper can trigger (AC13)', async () => {
    const result = await listCards(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })),
      'tok',
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('returns a network_error failure on network error', async () => {
    const fetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof globalThis.fetch
    const result = await listCards(makeDeps(fetch), 'tok')
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })

  it('returns a NON-401 failure when any item fails schema (safe hydration skip, not a session loss)', async () => {
    const invalid = { id: 'not-a-uuid', platform: 'youtube' } // missing required fields
    const result = await listCards(makeDeps(mockFetch(200, [CARD, invalid])), 'tok')
    expect(result).toEqual({ ok: false, code: 'internal' })
  })

  it('returns { ok: true, cards: [] } when server returns []', async () => {
    const result = await listCards(makeDeps(mockFetch(200, [])), 'tok')
    expect(result).toEqual({ ok: true, cards: [] })
  })
})
