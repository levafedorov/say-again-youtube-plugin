import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { TranslationRetryState } from './translation-retry-repository'

// Stateful in-memory mock of wxt/storage so get/set/clear round-trip against a real
// backing value (same defineItem pattern as the repo).
let store: TranslationRetryState = {}
const watchCb = vi.fn()
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: vi.fn(async () => store),
      setValue: vi.fn(async (v: TranslationRetryState) => {
        store = v
      }),
      watch: vi.fn((cb: (s: TranslationRetryState) => void) => {
        watchCb.mockImplementation(cb)
        return () => {}
      }),
    }),
  },
}))

import { clearRetryEntry, watchRetryState } from './translation-retry-repository'

beforeEach(() => {
  store = {}
  watchCb.mockReset()
})

describe('translation-retry-repository — clearRetryEntry', () => {
  it('removes the entry for the given card (so it is retried again)', async () => {
    store = { a: { attempts: 6, nextAttemptAt: 100 }, b: { attempts: 2, nextAttemptAt: 50 } }
    await clearRetryEntry('a')
    expect(store).toEqual({ b: { attempts: 2, nextAttemptAt: 50 } })
  })

  it('is a no-op when the card has no entry (does not create one)', async () => {
    store = { b: { attempts: 2, nextAttemptAt: 50 } }
    await clearRetryEntry('missing')
    expect(store).toEqual({ b: { attempts: 2, nextAttemptAt: 50 } })
  })

  it('leaves the other cards untouched', async () => {
    store = {
      a: { attempts: 6, nextAttemptAt: 100 },
      b: { attempts: 6, nextAttemptAt: 200 },
      c: { attempts: 1, nextAttemptAt: 300 },
    }
    await clearRetryEntry('b')
    expect(store).toEqual({
      a: { attempts: 6, nextAttemptAt: 100 },
      c: { attempts: 1, nextAttemptAt: 300 },
    })
  })
})

describe('translation-retry-repository — watchRetryState', () => {
  it('forwards storage changes to the callback', () => {
    const cb = vi.fn()
    watchRetryState(cb)
    const next: TranslationRetryState = { a: { attempts: 3, nextAttemptAt: 10 } }
    watchCb(next)
    expect(cb).toHaveBeenCalledWith(next)
  })
})
