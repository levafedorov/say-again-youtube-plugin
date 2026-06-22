import { describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createTranslationService } from './translation-service.js'
import type { TranslationProvider } from '../providers/translation-provider.js'
import type { TranslationsCache } from '../providers/translations-cache.js'

const silentLogger = { error: vi.fn() }
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

function makeCache(overrides: Partial<TranslationsCache> = {}): TranslationsCache {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => {}),
    ...overrides,
  }
}

function makeProvider(overrides: Partial<TranslationProvider> = {}): TranslationProvider {
  return {
    translate: vi.fn(async () => 'translated'),
    ...overrides,
  }
}

describe('translation service', () => {
  it('AC4: a cache hit returns the cached value without calling the provider', async () => {
    const cache = makeCache({ get: vi.fn(async () => 'кот') })
    const provider = makeProvider()
    const service = createTranslationService({ cache, provider, logger: silentLogger })

    const result = await service.translate('cat', 'ru')

    expect(result).toBe('кот')
    expect(provider.translate).not.toHaveBeenCalled()
    expect(cache.put).not.toHaveBeenCalled()
    expect(cache.get).toHaveBeenCalledWith('ru', sha256('cat'))
  })

  it('AC3: a cache miss calls the provider, writes the cache, and returns the result', async () => {
    const cache = makeCache()
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({ cache, provider, logger: silentLogger })

    const result = await service.translate('cat', 'ru')

    expect(result).toBe('кот')
    expect(provider.translate).toHaveBeenCalledWith('cat', 'ru')
    expect(cache.put).toHaveBeenCalledWith('ru', sha256('cat'), 'cat', 'кот')
  })

  it('AC6: a provider failure propagates and the cache is NOT written', async () => {
    const vendorError = new Error('vendor down')
    const cache = makeCache()
    const provider = makeProvider({
      translate: vi.fn(async () => {
        throw vendorError
      }),
    })
    const service = createTranslationService({ cache, provider, logger: silentLogger })

    await expect(service.translate('cat', 'ru')).rejects.toBe(vendorError)
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('treats an empty cached value as a miss (poisoned row self-heals)', async () => {
    const cache = makeCache({ get: vi.fn(async () => '') })
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({ cache, provider, logger: silentLogger })

    const result = await service.translate('cat', 'ru')

    expect(result).toBe('кот')
    expect(provider.translate).toHaveBeenCalledWith('cat', 'ru')
    expect(cache.put).toHaveBeenCalledWith('ru', sha256('cat'), 'cat', 'кот')
  })

  it('T-30: a cache READ failure falls through to the vendor', async () => {
    const cache = makeCache({
      get: vi.fn(async () => {
        throw new Error('cache db unreachable')
      }),
    })
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({ cache, provider, logger: silentLogger })

    const result = await service.translate('cat', 'ru')

    expect(result).toBe('кот')
    expect(provider.translate).toHaveBeenCalledWith('cat', 'ru')
  })

  it('T-30: a cache WRITE failure does not fail the request', async () => {
    const cache = makeCache({
      put: vi.fn(async () => {
        throw new Error('cache db unreachable')
      }),
    })
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({ cache, provider, logger: silentLogger })

    await expect(service.translate('cat', 'ru')).resolves.toBe('кот')
  })
})
