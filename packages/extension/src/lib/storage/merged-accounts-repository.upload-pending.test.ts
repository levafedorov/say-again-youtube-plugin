// Acceptance tests for DW-147 / batch `throttle-bulk-billing` item 2 — the persisted
// upload-pending flag that feeds the fourth hydrate guard (B3).
//
// Written from the "Public interface" block in the batch journal and DD-41; the
// implementation on `fix/bulk-upload-capacity` was not read (§13.6).
//
// Why this has to be PERSISTED rather than a variable in the worker: MV3 evicts the
// background worker constantly. A flag held in memory is gone by the next wake-up, and
// the pass that runs then hydrates and deletes the very cards the flag existed to
// protect. That is the whole reason it lives beside `hasMerged` in storage.
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Stateful in-memory mock of wxt/storage, keyed BY ITEM KEY. The existing
// merged-accounts test uses a single shared backing value, which would make two
// defineItem calls share one array — and this file's whole point is that the
// upload-pending fact has its own home, separate from `hasMerged`.
const stores = new Map<string, unknown>()
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: (key: string, opts?: { fallback?: unknown }) => ({
      getValue: vi.fn(async () => (stores.has(key) ? stores.get(key) : opts?.fallback)),
      setValue: vi.fn(async (v: unknown) => {
        stores.set(key, v)
      }),
      watch: vi.fn(() => () => {}),
    }),
  },
}))

import {
  hasMerged,
  markMerged,
  isUploadPending,
  setUploadPending,
  clearUploadPending,
} from './merged-accounts-repository'

beforeEach(() => {
  stores.clear()
})

describe('upload-pending flag (B3)', () => {
  it('an account nobody has uploaded for is not pending', async () => {
    expect(await isUploadPending('user-123')).toBe(false)
  })

  it('set then read round-trips true', async () => {
    await setUploadPending('user-123')
    expect(await isUploadPending('user-123')).toBe(true)
  })

  it('clear puts it back to false', async () => {
    await setUploadPending('user-123')
    await clearUploadPending('user-123')
    expect(await isUploadPending('user-123')).toBe(false)
  })

  it('is keyed per account — one user pending does not block another', async () => {
    // Two people share a laptop. A failed upload for one of them must not stop the
    // other's cards arriving from their phone.
    await setUploadPending('user-123')
    expect(await isUploadPending('user-456')).toBe(false)
  })

  it('setting twice is idempotent, and one clear is enough', async () => {
    await setUploadPending('user-123')
    await setUploadPending('user-123')
    await clearUploadPending('user-123')
    expect(await isUploadPending('user-123')).toBe(false)
  })

  it('clearing an account that was never pending is a harmless no-op', async () => {
    await setUploadPending('user-123')
    await clearUploadPending('user-456')
    expect(await isUploadPending('user-123')).toBe(true)
    expect(await isUploadPending('user-456')).toBe(false)
  })

  it('is a SEPARATE fact from hasMerged, in both directions', async () => {
    // DD-41 rejected overloading `hasMerged`: clearing that one on a failed re-upload
    // would also re-arm the one-shot settings merge, pushing this device's settings
    // over newer cloud settings on the next sign-in. Two facts, two homes.
    await setUploadPending('user-123')
    expect(await hasMerged('user-123')).toBe(false)

    await markMerged('user-456')
    expect(await isUploadPending('user-456')).toBe(false)

    await markMerged('user-123')
    expect(await isUploadPending('user-123')).toBe(true)
  })
})
