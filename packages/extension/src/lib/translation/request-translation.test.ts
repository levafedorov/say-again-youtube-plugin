import { describe, it, expect, vi } from 'vitest'
import { requestTranslation, type TranslationDeps } from './request-translation'

function makeDeps(status: number, body: unknown): TranslationDeps {
  return {
    fetch: vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      json: () => Promise.resolve(body),
    }) as unknown as typeof globalThis.fetch,
    baseUrl: 'http://localhost:3000',
  }
}

describe('requestTranslation', () => {
  it('200 + { translation } → { ok: true, translation }', async () => {
    const deps = makeDeps(200, { translation: 'привет' })
    const result = await requestTranslation(deps, { text: 'hello', targetLang: 'ru' })

    expect(result).toEqual({ ok: true, translation: 'привет' })
    expect(deps.fetch).toHaveBeenCalledOnce()
  })

  it('200 with missing translation field → { ok: false, translation_unavailable }', async () => {
    const deps = makeDeps(200, {})
    const result = await requestTranslation(deps, { text: 'hello', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'translation_unavailable' })
  })

  it('200 with empty-string translation → { ok: false, translation_unavailable }', async () => {
    const deps = makeDeps(200, { translation: '' })
    const result = await requestTranslation(deps, { text: 'hello', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'translation_unavailable' })
  })

  it('400 + { error: { code } } body → { ok: false, code }', async () => {
    const deps = makeDeps(400, { error: { code: 'validation_failed', message: 'bad' } })
    const result = await requestTranslation(deps, { text: 'hello', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'validation_failed' })
  })

  it('503 translation_unavailable → { ok: false, code: "translation_unavailable" }', async () => {
    const deps = makeDeps(503, {
      error: { code: 'translation_unavailable', message: 'unavailable' },
    })
    const result = await requestTranslation(deps, { text: 'hello', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'translation_unavailable' })
  })

  it('fetch rejects → { ok: false, code: "network_error" }', async () => {
    const deps: TranslationDeps = {
      fetch: vi.fn().mockRejectedValue(new Error('NetworkError')) as unknown as typeof globalThis.fetch,
      baseUrl: 'http://localhost:3000',
    }
    const result = await requestTranslation(deps, { text: 'hello', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'network_error' })
  })

  it('invalid targetLang → safeParse fails, no network call', async () => {
    const fetchMock = vi.fn()
    const deps: TranslationDeps = {
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      baseUrl: 'http://localhost:3000',
    }
    const result = await requestTranslation(deps, {
      text: 'hello',
      targetLang: 'not_a_lang' as never,
    })

    expect(result).toEqual({ ok: false, code: 'validation_failed' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('empty text → safeParse fails (minLength), no network call', async () => {
    const fetchMock = vi.fn()
    const deps: TranslationDeps = {
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      baseUrl: 'http://localhost:3000',
    }
    const result = await requestTranslation(deps, { text: '', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'validation_failed' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('whitespace-only text → safeParse fails (\\S regex), no network call', async () => {
    const fetchMock = vi.fn()
    const deps: TranslationDeps = {
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      baseUrl: 'http://localhost:3000',
    }
    const result = await requestTranslation(deps, { text: '   ', targetLang: 'ru' })

    expect(result).toEqual({ ok: false, code: 'validation_failed' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
