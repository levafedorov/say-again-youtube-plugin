import { describe, it, expect, vi, beforeEach } from 'vitest'

// Stateful in-memory mock of wxt/storage so hasMerged/markMerged round-trip
// against a real backing value (same defineItem pattern as the repo).
let store: string[] = []
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: vi.fn(async () => store),
      setValue: vi.fn(async (v: string[]) => { store = v }),
      watch: vi.fn(() => () => {}),
    }),
  },
}))

import { hasMerged, markMerged } from './merged-accounts-repository'

beforeEach(() => {
  store = []
})

describe('merged-accounts-repository (AC6/AC12)', () => {
  it('hasMerged is false for an unknown user', async () => {
    expect(await hasMerged('user-123')).toBe(false)
  })

  it('markMerged then hasMerged round-trips true (AC6)', async () => {
    await markMerged('user-123')
    expect(await hasMerged('user-123')).toBe(true)
  })

  it('keys by user.id — a different account is not marked (AC6)', async () => {
    await markMerged('user-123')
    expect(await hasMerged('user-456')).toBe(false)
  })

  it('markMerged is idempotent (no duplicate ids)', async () => {
    await markMerged('user-123')
    await markMerged('user-123')
    expect(store).toEqual(['user-123'])
  })

  it('tracks multiple accounts independently', async () => {
    await markMerged('user-123')
    await markMerged('user-456')
    expect(await hasMerged('user-123')).toBe(true)
    expect(await hasMerged('user-456')).toBe(true)
    expect(store).toEqual(['user-123', 'user-456'])
  })
})
