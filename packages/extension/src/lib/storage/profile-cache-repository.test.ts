import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { CachedProfile } from './profile-cache'

// Stateful in-memory mock of wxt/storage so get/set/clear round-trip against a
// real backing value (same defineItem pattern as the repo).
let store: CachedProfile | null = null
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: vi.fn(async () => store),
      setValue: vi.fn(async (v: CachedProfile | null) => { store = v }),
      watch: vi.fn(() => () => {}),
    }),
  },
}))

import {
  getCachedProfile,
  setCachedProfile,
  clearCachedProfile,
} from './profile-cache-repository'

const PROFILE: CachedProfile = {
  native_language: 'ru',
  hover_to_pause: true,
  subscription_status: 'active',
  card_limit: null,
}

beforeEach(() => {
  store = null
})

describe('profile-cache-repository (AC2/AC8)', () => {
  it('getCachedProfile is null when nothing is cached', async () => {
    expect(await getCachedProfile()).toBeNull()
  })

  it('setCachedProfile then getCachedProfile round-trips the value', async () => {
    await setCachedProfile(PROFILE)
    expect(await getCachedProfile()).toEqual(PROFILE)
  })

  it('clearCachedProfile resets to null (AC8 — no cross-account leak)', async () => {
    await setCachedProfile(PROFILE)
    await clearCachedProfile()
    expect(await getCachedProfile()).toBeNull()
  })
})
