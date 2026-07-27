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

  it('hydrate() populates the refs from repo.getState', async () => {
    const persisted: UiState = {
      sidebar_open: true,
      current_video_only: true,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      cards_panel_open: true,
      dashboard_open: true,
    }
    vi.mocked(repo.getState).mockResolvedValue(persisted)

    const store = useUiStore()
    await store.hydrate()

    expect(repo.getState).toHaveBeenCalledOnce()
    expect(store.sidebarOpen).toBe(true)
    expect(store.currentVideoOnly).toBe(true)
    expect(store.firstCaptureHintDone).toBe(true)
    expect(store.firstRunLanguagePrompted).toBe(true)
    expect(store.cardsPanelOpen).toBe(true)
    expect(store.dashboardOpen).toBe(true)
  })

  it('toggleSidebar() flips sidebarOpen and persists the full state', () => {
    const store = useUiStore()
    store.toggleSidebar()

    expect(store.sidebarOpen).toBe(true)
    expect(repo.setState).toHaveBeenCalledWith({
      sidebar_open: true,
      current_video_only: false,
      first_capture_hint_done: false,
      first_run_language_prompted: false,
      cards_panel_open: false,
      dashboard_open: false,
    })
  })

  it('setDashboardOpen()/toggleDashboard() flip dashboardOpen and persist it — independent of cardsPanelOpen (9.2)', () => {
    const store = useUiStore()

    store.setDashboardOpen(true)
    expect(store.dashboardOpen).toBe(true)
    // The watch-page panel state is untouched — the two decks keep independent state (DD-19).
    expect(store.cardsPanelOpen).toBe(false)
    expect(repo.setState).toHaveBeenCalledWith({
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: false,
      first_run_language_prompted: false,
      cards_panel_open: false,
      dashboard_open: true,
    })

    store.toggleDashboard()
    expect(store.dashboardOpen).toBe(false)
    expect(repo.setState).toHaveBeenLastCalledWith(
      expect.objectContaining({ dashboard_open: false, cards_panel_open: false }),
    )
  })

  it('setCurrentVideoOnly() sets the ref and persists the full state', () => {
    const store = useUiStore()
    store.setCurrentVideoOnly(true)

    expect(store.currentVideoOnly).toBe(true)
    expect(repo.setState).toHaveBeenCalledWith({
      sidebar_open: false,
      current_video_only: true,
      first_capture_hint_done: false,
      first_run_language_prompted: false,
      cards_panel_open: false,
      dashboard_open: false,
    })
  })

  it('markFirstCaptureHintDone() sets the flag once and persists it', () => {
    const store = useUiStore()
    expect(store.firstCaptureHintDone).toBe(false)

    store.markFirstCaptureHintDone()
    expect(store.firstCaptureHintDone).toBe(true)
    expect(repo.setState).toHaveBeenCalledWith({
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: true,
      first_run_language_prompted: false,
      cards_panel_open: false,
      dashboard_open: false,
    })

    // Idempotent: a second call is a no-op (no extra persist), so App.vue's count
    // watcher can call it on every card change without churning storage.
    vi.mocked(repo.setState).mockClear()
    store.markFirstCaptureHintDone()
    expect(repo.setState).not.toHaveBeenCalled()
  })

  it('markFirstRunLanguagePrompted() sets the flag once and persists it', () => {
    const store = useUiStore()
    expect(store.firstRunLanguagePrompted).toBe(false)

    store.markFirstRunLanguagePrompted()
    expect(store.firstRunLanguagePrompted).toBe(true)
    expect(repo.setState).toHaveBeenCalledWith({
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: false,
      first_run_language_prompted: true,
      cards_panel_open: false,
      dashboard_open: false,
    })

    // Idempotent: a second call is a no-op (the first-run window is shown once).
    vi.mocked(repo.setState).mockClear()
    store.markFirstRunLanguagePrompted()
    expect(repo.setState).not.toHaveBeenCalled()
  })

  it('flash() sets the notice and auto-clears it after 3s', () => {
    vi.useFakeTimers()
    try {
      const store = useUiStore()
      expect(store.flashNotice).toBeNull()

      store.flash('Something went wrong — try again.')
      expect(store.flashNotice).toBe('Something went wrong — try again.')

      vi.advanceTimersByTime(2999)
      expect(store.flashNotice).toBe('Something went wrong — try again.')
      vi.advanceTimersByTime(1)
      expect(store.flashNotice).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('flash() called again resets the 3s timer and replaces the message', () => {
    vi.useFakeTimers()
    try {
      const store = useUiStore()
      store.flash('first')
      vi.advanceTimersByTime(2000)
      store.flash('second') // resets the timer + swaps the text
      expect(store.flashNotice).toBe('second')

      vi.advanceTimersByTime(2000) // 4s since 'first', but only 2s since 'second'
      expect(store.flashNotice).toBe('second')
      vi.advanceTimersByTime(1000) // 3s since 'second'
      expect(store.flashNotice).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
