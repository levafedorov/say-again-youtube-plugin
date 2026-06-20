import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { UiState } from '../lib/storage/ui-state'

// The repository is the storage-coupled boundary (chrome.storage is absent
// under environment: 'node'); mock it so the store logic is exercised in isolation.
vi.mock('../lib/storage/ui-state-repository', () => ({
  getState: vi.fn(),
  // setState returns a Promise in production (uiItem.setValue); mirror that so
  // persist()'s rejection handler has something to chain onto.
  setState: vi.fn(() => Promise.resolve()),
}))

import * as repo from '../lib/storage/ui-state-repository'
import { useUiStore } from './ui'

describe('ui store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('hydrate() populates both refs from repo.getState', async () => {
    const persisted: UiState = { sidebar_open: true, current_video_only: true }
    vi.mocked(repo.getState).mockResolvedValue(persisted)

    const store = useUiStore()
    await store.hydrate()

    expect(repo.getState).toHaveBeenCalledOnce()
    expect(store.sidebarOpen).toBe(true)
    expect(store.currentVideoOnly).toBe(true)
  })

  it('toggleSidebar() flips sidebarOpen and persists the full state', () => {
    const store = useUiStore()
    store.toggleSidebar()

    expect(store.sidebarOpen).toBe(true)
    expect(repo.setState).toHaveBeenCalledWith({ sidebar_open: true, current_video_only: false })
  })

  it('setCurrentVideoOnly() sets the ref and persists the full state', () => {
    const store = useUiStore()
    store.setCurrentVideoOnly(true)

    expect(store.currentVideoOnly).toBe(true)
    expect(repo.setState).toHaveBeenCalledWith({ sidebar_open: false, current_video_only: true })
  })
})
