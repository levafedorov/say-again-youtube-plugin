import { describe, it, expect, vi } from 'vitest'
import { bulkUploadCards, mergeProfileSettings } from './merge-api'
import type { CardApiDeps } from './cards-api'
import type { Card } from '@say-again/shared'
import type { Settings } from '../storage/settings'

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

const SETTINGS: Settings = { hover_to_pause: true, native_language: 'ru' }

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

describe('bulkUploadCards', () => {
  it('returns { ok: true } on 200', async () => {
    const result = await bulkUploadCards(makeDeps(mockFetch(200, { ok: true })), 'tok', [CARD])
    expect(result).toEqual({ ok: true })
  })

  it('POSTs to /cards/bulk with Authorization header and the card array body', async () => {
    const fetch = mockFetch(200, { ok: true })
    await bulkUploadCards(makeDeps(fetch), 'my-token', [CARD])
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[0]).toBe('https://api.example.com/cards/bulk')
    expect(call[1]?.headers).toMatchObject({ Authorization: 'Bearer my-token' })
    expect(JSON.parse(call[1]?.body as string)).toEqual([{ ...CARD }])
  })

  it('maps 401 to unauthenticated code', async () => {
    const result = await bulkUploadCards(
      makeDeps(mockFetch(401, { error: { code: 'unauthenticated' } })), 'tok', [CARD],
    )
    expect(result).toEqual({ ok: false, code: 'unauthenticated' })
  })

  it('maps 503 to service_unavailable code', async () => {
    const result = await bulkUploadCards(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })), 'tok', [CARD],
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a thrown fetch to network_error', async () => {
    const result = await bulkUploadCards(makeDeps(throwingFetch()), 'tok', [CARD])
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })
})

describe('mergeProfileSettings', () => {
  it('returns { ok: true } on 200', async () => {
    const result = await mergeProfileSettings(makeDeps(mockFetch(200, { ok: true })), 'tok', SETTINGS)
    expect(result).toEqual({ ok: true })
  })

  it('POSTs to /profile/merge with the native_language + hover_to_pause body', async () => {
    const fetch = mockFetch(200, { ok: true })
    await mergeProfileSettings(makeDeps(fetch), 'my-token', SETTINGS)
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(call[0]).toBe('https://api.example.com/profile/merge')
    expect(call[1]?.headers).toMatchObject({ Authorization: 'Bearer my-token' })
    expect(JSON.parse(call[1]?.body as string)).toEqual({ native_language: 'ru', hover_to_pause: true })
  })

  it('maps 503 to service_unavailable code', async () => {
    const result = await mergeProfileSettings(
      makeDeps(mockFetch(503, { error: { code: 'service_unavailable' } })), 'tok', SETTINGS,
    )
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
  })

  it('maps a thrown fetch to network_error', async () => {
    const result = await mergeProfileSettings(makeDeps(throwingFetch()), 'tok', SETTINGS)
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })
})
