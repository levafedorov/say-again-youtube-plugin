import { describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createTranslationService } from './translation-service.js'
import { DomainError } from './errors.js'
import type { TranslationProvider } from '../providers/translation-provider.js'
import type { TranslationsCache } from '../providers/translations-cache.js'
import type { TranslationBudget, TranslationBudgetDecision } from '../providers/translation-budget.js'

// A fresh logger per test: the budget's "once a day" line is latched, so tests
// about it must not inherit another test's call history.
const makeLogger = () => ({ error: vi.fn(), warn: vi.fn() })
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

// DD-36: the budget is a REQUIRED dependency of the service, shaped like the cache —
// a three-line stub is enough to drive every branch.
const GRANTED: TranslationBudgetDecision = {
  granted: true,
  day: '2026-08-09',
  used: 500,
  budget: 20000,
}
const REFUSED: TranslationBudgetDecision = {
  granted: false,
  day: '2026-08-09',
  used: 19_999,
  budget: 20000,
}

function makeBudget(overrides: Partial<TranslationBudget> = {}): TranslationBudget {
  return {
    reserve: vi.fn(async () => ({ ...GRANTED })),
    ...overrides,
  }
}

function refusingBudget(decision: TranslationBudgetDecision = REFUSED): TranslationBudget {
  return makeBudget({ reserve: vi.fn(async () => ({ ...decision })) })
}

describe('translation service', () => {
  it('AC4: a cache hit returns the cached value without calling the provider', async () => {
    const cache = makeCache({ get: vi.fn(async () => 'кот') })
    const provider = makeProvider()
    const service = createTranslationService({
      cache,
      provider,
      budget: makeBudget(),
      logger: makeLogger(),
    })

    const result = await service.translate('cat', 'ru')

    expect(result).toBe('кот')
    expect(provider.translate).not.toHaveBeenCalled()
    expect(cache.put).not.toHaveBeenCalled()
    expect(cache.get).toHaveBeenCalledWith('ru', sha256('cat'))
  })

  it('AC3: a cache miss calls the provider, writes the cache, and returns the result', async () => {
    const cache = makeCache()
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({
      cache,
      provider,
      budget: makeBudget(),
      logger: makeLogger(),
    })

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
    const service = createTranslationService({
      cache,
      provider,
      budget: makeBudget(),
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).rejects.toBe(vendorError)
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('treats an empty cached value as a miss (poisoned row self-heals)', async () => {
    const cache = makeCache({ get: vi.fn(async () => '') })
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({
      cache,
      provider,
      budget: makeBudget(),
      logger: makeLogger(),
    })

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
    const service = createTranslationService({
      cache,
      provider,
      budget: makeBudget(),
      logger: makeLogger(),
    })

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
    const service = createTranslationService({
      cache,
      provider,
      budget: makeBudget(),
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).resolves.toBe('кот')
  })
})

// DD-36 / DW-99. The counting rule is the whole point: the budget counts VENDOR
// CALLS and only vendor calls, because that is the only count that matches an
// invoice. Everything below pins one step of that rule.
describe('translation service — the daily character budget (DD-36)', () => {
  it('AC-A2.1: a cache hit costs nothing — the budget is never even consulted', async () => {
    const cache = makeCache({ get: vi.fn(async () => 'кот') })
    const budget = makeBudget()
    const service = createTranslationService({
      cache,
      provider: makeProvider(),
      budget,
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).resolves.toBe('кот')
    expect(budget.reserve).not.toHaveBeenCalled()
  })

  it('AC-A2.1: a cache MISS reserves exactly the characters of the text about to be sent', async () => {
    const budget = makeBudget()
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider(),
      budget,
      logger: makeLogger(),
    })

    await service.translate('cat', 'ru')

    expect(budget.reserve).toHaveBeenCalledTimes(1)
    expect(budget.reserve).toHaveBeenCalledWith(3)
  })

  it('counts characters as text.length — an emoji costs two, erring toward refusing early', async () => {
    // The accounting unit is UTF-16 code units, the same unit the Zod cap uses
    // (DD-36 consequences). It is ours, and is not promised to equal Google's line
    // item; over-counting is the safe direction for a spending cap.
    const budget = makeBudget()
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider(),
      budget,
      logger: makeLogger(),
    })

    await service.translate('a😀', 'ru')

    expect(budget.reserve).toHaveBeenCalledWith(3)
  })

  it('reserves BEFORE the vendor is called, never after it', async () => {
    // Recording spend after the fact never binds: N requests arriving together all
    // see room, all call the vendor, and the cap is exceeded by whatever the burst
    // was — and a burst is exactly the abuse shape DW-99 is about.
    const order: string[] = []
    const budget = makeBudget({
      reserve: vi.fn(async () => {
        order.push('reserve')
        return { ...GRANTED }
      }),
    })
    const provider = makeProvider({
      translate: vi.fn(async () => {
        order.push('vendor')
        return 'кот'
      }),
    })
    const service = createTranslationService({
      cache: makeCache(),
      provider,
      budget,
      logger: makeLogger(),
    })

    await service.translate('cat', 'ru')

    expect(order).toEqual(['reserve', 'vendor'])
  })

  it('AC-A2.2: when the day is spent the vendor is NOT called and the existing translation_unavailable is thrown', async () => {
    const budget = refusingBudget()
    const provider = makeProvider()
    const cache = makeCache()
    const service = createTranslationService({
      cache,
      provider,
      budget,
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).rejects.toMatchObject({
      code: 'translation_unavailable',
    })
    await expect(service.translate('cat', 'ru')).rejects.toBeInstanceOf(DomainError)
    expect(provider.translate).not.toHaveBeenCalled()
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('AC-A2.2: a budget of zero refuses everything — the kill switch needs no code deploy', async () => {
    const budget = refusingBudget({ granted: false, day: '2026-08-09', used: 0, budget: 0 })
    const provider = makeProvider()
    const service = createTranslationService({
      cache: makeCache(),
      provider,
      budget,
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).rejects.toMatchObject({
      code: 'translation_unavailable',
    })
    expect(provider.translate).not.toHaveBeenCalled()
  })

  it('fails CLOSED: a reservation that cannot be taken refuses the request, it does not wave it through', async () => {
    // The tempting wrong behaviour — "the store is down, do not block the user, call
    // the vendor anyway" — is precisely the hole this item exists to close. It is the
    // deliberate opposite of the cache's fall-through rule (T-30): the cache is an
    // optimization, the budget is the policy.
    const storeError = new Error('supabase unreachable')
    const budget = makeBudget({
      reserve: vi.fn(async () => {
        throw storeError
      }),
    })
    const provider = makeProvider()
    const logger = makeLogger()
    const service = createTranslationService({
      cache: makeCache(),
      provider,
      budget,
      logger,
    })

    await expect(service.translate('cat', 'ru')).rejects.toMatchObject({
      code: 'translation_unavailable',
    })
    expect(provider.translate).not.toHaveBeenCalled()
    // The cause is kept for the server log, never for the client (AC7).
    expect(logger.error).toHaveBeenCalled()
  })

  it('a cache read failure still goes through the budget before reaching the vendor', async () => {
    // Two best-effort/fail-closed rules meet here: a broken cache falls through
    // (T-30), and the fall-through must still be paid for.
    const budget = makeBudget()
    const provider = makeProvider({ translate: vi.fn(async () => 'кот') })
    const service = createTranslationService({
      cache: makeCache({
        get: vi.fn(async () => {
          throw new Error('cache db unreachable')
        }),
      }),
      provider,
      budget,
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).resolves.toBe('кот')
    expect(budget.reserve).toHaveBeenCalledWith(3)
  })

  it('a failed vendor call is NOT refunded — the reservation stands', async () => {
    // Deliberate (DD-36): a refund is a second write on the error path that can
    // itself fail, and a call we timed out on may have been billed anyway. A
    // reservation counts what we may be charged for.
    const budget = makeBudget()
    const cache = makeCache()
    const provider = makeProvider({
      translate: vi.fn(async () => {
        throw new Error('vendor 5xx')
      }),
    })
    const service = createTranslationService({
      cache,
      provider,
      budget,
      logger: makeLogger(),
    })

    await expect(service.translate('cat', 'ru')).rejects.toBeTruthy()
    // Exactly one reservation, and no compensating second call of any shape.
    expect(budget.reserve).toHaveBeenCalledTimes(1)
    expect(budget.reserve).toHaveBeenCalledWith(3)
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('AC-A2.8: a refusal is logged once, with four numbers and a date and nothing else', async () => {
    const logger = makeLogger()
    const budget = refusingBudget()
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider(),
      budget,
      logger,
    })

    await expect(service.translate('cat', 'ru')).rejects.toBeTruthy()

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith('[translate] daily character budget exhausted', {
      day: '2026-08-09',
      budget: 20000,
      used: 19_999,
      requested: 3,
    })
  })

  it('AC-A2.8: the log line carries no user text — not the phrase, not the translation', async () => {
    const logger = makeLogger()
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider({ translate: vi.fn(async () => 'секретный перевод') }),
      budget: refusingBudget(),
      logger,
    })

    await expect(service.translate('the quick brown fox', 'ru')).rejects.toBeTruthy()

    const logged = JSON.stringify(logger.warn.mock.calls)
    expect(logged).not.toContain('quick brown fox')
    expect(logged).not.toContain('секретный')
  })

  it('AC-A2.8: two refusals on the SAME day produce exactly one log line', async () => {
    const logger = makeLogger()
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider(),
      budget: refusingBudget(),
      logger,
    })

    await expect(service.translate('cat', 'ru')).rejects.toBeTruthy()
    await expect(service.translate('dog', 'ru')).rejects.toBeTruthy()

    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('AC-A2.8/AC-A2.6: a refusal on the NEXT UTC day logs again — the latch is per day, not forever', async () => {
    const logger = makeLogger()
    const days = ['2026-08-09', '2026-08-09', '2026-08-10']
    let call = 0
    const budget = makeBudget({
      reserve: vi.fn(async () => ({ ...REFUSED, day: days[call++]! })),
    })
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider(),
      budget,
      logger,
    })

    for (const _ of days) {
      await expect(service.translate('cat', 'ru')).rejects.toBeTruthy()
    }

    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(logger.warn.mock.calls[0]![1]).toMatchObject({ day: '2026-08-09' })
    expect(logger.warn.mock.calls[1]![1]).toMatchObject({ day: '2026-08-10' })
  })

  it('the latch lives in the service closure — a second service starts with a clean slate', async () => {
    const logger = makeLogger()
    const deps = {
      cache: makeCache(),
      provider: makeProvider(),
      budget: refusingBudget(),
      logger,
    }

    await expect(createTranslationService(deps).translate('cat', 'ru')).rejects.toBeTruthy()
    await expect(createTranslationService(deps).translate('cat', 'ru')).rejects.toBeTruthy()

    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('a granted reservation logs nothing at all — the line means "we are being abused or we are growing"', async () => {
    const logger = makeLogger()
    const service = createTranslationService({
      cache: makeCache(),
      provider: makeProvider(),
      budget: makeBudget(),
      logger,
    })

    await service.translate('cat', 'ru')

    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })
})
