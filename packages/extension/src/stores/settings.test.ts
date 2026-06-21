import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Settings } from '../lib/storage/settings'

// The repository is the storage-coupled boundary (chrome.storage is absent
// under environment: 'node'); mock it so the store logic is exercised in isolation.
vi.mock('../lib/storage/settings-repository', () => ({
  getSettings: vi.fn(),
  // setSettings returns a Promise in production (settingsItem.setValue); mirror
  // that so persist()'s rejection handler has something to chain onto.
  setSettings: vi.fn(() => Promise.resolve()),
}))

import * as repo from '../lib/storage/settings-repository'
import { useSettingsStore } from './settings'

describe('settings store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('hydrate() populates hoverToPause from repo.getSettings', async () => {
    const persisted: Settings = { hover_to_pause: true }
    vi.mocked(repo.getSettings).mockResolvedValue(persisted)

    const store = useSettingsStore()
    await store.hydrate()

    expect(repo.getSettings).toHaveBeenCalledOnce()
    expect(store.hoverToPause).toBe(true)
  })

  it('setHoverToPause() sets the ref and persists the full record', () => {
    const store = useSettingsStore()
    store.setHoverToPause(true)

    expect(store.hoverToPause).toBe(true)
    expect(repo.setSettings).toHaveBeenCalledWith({ hover_to_pause: true })
  })

  it('setHoverToPause(false) persists the full record', () => {
    const store = useSettingsStore()
    store.setHoverToPause(true)
    store.setHoverToPause(false)

    expect(store.hoverToPause).toBe(false)
    expect(repo.setSettings).toHaveBeenLastCalledWith({ hover_to_pause: false })
  })
})
