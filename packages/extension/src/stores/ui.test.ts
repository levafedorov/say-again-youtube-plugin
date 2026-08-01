import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { UiState } from '../lib/storage/ui-state'

// The repository is the storage-coupled boundary (chrome.storage is absent
// under environment: 'node'); mock it so the store logic is exercised in isolation.
vi.mock('../lib/storage/ui-state-repository', () => ({
  getState: vi.fn(),
  // patchState returns a Promise in production (read-modify-write through the
  // repository's write chain); mirror that so persist()'s rejection handler has
  // something to chain onto. Since DD-30 the store patches only the field it
  // changed, so the recorded argument is a Partial<UiState>, not the whole record.
  patchState: vi.fn(() => Promise.resolve()),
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
      deck_open: true,
    }
    vi.mocked(repo.getState).mockResolvedValue(persisted)

    const store = useUiStore()
    await store.hydrate()

    expect(repo.getState).toHaveBeenCalledOnce()
    expect(store.sidebarOpen).toBe(true)
    expect(store.currentVideoOnly).toBe(true)
    expect(store.firstCaptureHintDone).toBe(true)
    expect(store.firstRunLanguagePrompted).toBe(true)
    expect(store.deckOpen).toBe(true)
  })

  it('toggleSidebar() flips sidebarOpen and persists it', () => {
    const store = useUiStore()
    store.toggleSidebar()

    expect(store.sidebarOpen).toBe(true)
    expect(repo.patchState).toHaveBeenCalledWith({ sidebar_open: true })
  })

  // RE-AIMED (was: "setDashboardOpen()/toggleDashboard() … independent of cardsPanelOpen
  // (9.2)"). That case asserted DD-19's independence — it set the state open and then
  // demanded it be closed — which is precisely what AC-S1.1/AC-S1.2 reverse. Its name,
  // its body and its citation were all obsolete, so it is re-pointed at the requirement
  // as it now stands rather than patched into passing.
  it('setDeckOpen()/toggleDeck() drive the ONE shared deck state (AC-S1.1/AC-S1.2)', () => {
    const store = useUiStore()
    // The deck starts closed — a fresh surface shows nothing until the user asks (AC-81).
    expect(store.deckOpen).toBe(false)

    store.setDeckOpen(true)
    expect(store.deckOpen).toBe(true)
    // Exactly one field goes to storage. Not the whole record: a surface holding a
    // stale copy of a neighbouring field would otherwise write its staleness back,
    // and under one shared deck state that closes a deck nobody asked to close (DD-30).
    expect(repo.patchState).toHaveBeenCalledWith({ deck_open: true })

    store.toggleDeck()
    expect(store.deckOpen).toBe(false)
    expect(repo.patchState).toHaveBeenLastCalledWith({ deck_open: false })

    // Closing is reachable from the toggle too — a toggle that only ever opened would
    // still satisfy "opening crosses over" and be useless (AC-S1.2).
    store.toggleDeck()
    expect(store.deckOpen).toBe(true)
    expect(repo.patchState).toHaveBeenLastCalledWith({ deck_open: true })

    store.setDeckOpen(false)
    expect(store.deckOpen).toBe(false)
    expect(repo.patchState).toHaveBeenLastCalledWith({ deck_open: false })
  })

  it('the six per-surface members are gone — one fact, one name (DD-30)', () => {
    // Removed rather than aliased: two names for one fact is how the split grows back.
    // Read through an index signature because the members no longer exist on the type.
    const store = useUiStore() as unknown as Record<string, unknown>
    for (const gone of [
      'cardsPanelOpen',
      'setCardsPanelOpen',
      'toggleCardsPanel',
      'dashboardOpen',
      'setDashboardOpen',
      'toggleDashboard',
    ]) {
      expect(store[gone], `${gone} should no longer exist on the ui store`).toBeUndefined()
    }
  })

  it('hydrate() never hands the UI an undefined deck state (AC-S1.4)', async () => {
    // The shape a SWALLOWED migration leaves behind: WXT catches a throwing migration
    // and logs it, so the record can come back at its old shape with no `deck_open` at
    // all. Whatever else is wrong at that point, the store must still expose a real
    // boolean — the deck is either drawn or it is not, and `undefined` is neither.
    vi.mocked(repo.getState).mockResolvedValue({
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: false,
      first_run_language_prompted: false,
    } as unknown as UiState)

    const store = useUiStore()
    await store.hydrate()

    expect(typeof store.deckOpen).toBe('boolean')
    expect(store.deckOpen).toBe(false)
  })

  it('every setter patches exactly one field — none writes back a neighbour it never touched (DD-30, AC-S1.5)', () => {
    const store = useUiStore()
    store.toggleSidebar()
    store.setCurrentVideoOnly(true)
    store.setDeckOpen(true)
    store.markFirstCaptureHintDone()
    store.markFirstRunLanguagePrompted()

    const calls = vi.mocked(repo.patchState).mock.calls
    expect(calls.length).toBe(5)
    for (const [patch] of calls) {
      expect(Object.keys(patch as object)).toHaveLength(1)
    }
    // …and between them they cover every persisted field, each under its own key.
    expect(calls.flatMap(([p]) => Object.keys(p as object)).sort()).toEqual([
      'current_video_only',
      'deck_open',
      'first_capture_hint_done',
      'first_run_language_prompted',
      'sidebar_open',
    ])
  })

  it('setCurrentVideoOnly() sets the ref and persists it', () => {
    const store = useUiStore()
    store.setCurrentVideoOnly(true)

    expect(store.currentVideoOnly).toBe(true)
    expect(repo.patchState).toHaveBeenCalledWith({ current_video_only: true })
  })

  it('markFirstCaptureHintDone() sets the flag once and persists it', () => {
    const store = useUiStore()
    expect(store.firstCaptureHintDone).toBe(false)

    store.markFirstCaptureHintDone()
    expect(store.firstCaptureHintDone).toBe(true)
    expect(repo.patchState).toHaveBeenCalledWith({ first_capture_hint_done: true })

    // Idempotent: a second call is a no-op (no extra persist), so App.vue's count
    // watcher can call it on every card change without churning storage.
    vi.mocked(repo.patchState).mockClear()
    store.markFirstCaptureHintDone()
    expect(repo.patchState).not.toHaveBeenCalled()
  })

  it('markFirstRunLanguagePrompted() sets the flag once and persists it', () => {
    const store = useUiStore()
    expect(store.firstRunLanguagePrompted).toBe(false)

    store.markFirstRunLanguagePrompted()
    expect(store.firstRunLanguagePrompted).toBe(true)
    expect(repo.patchState).toHaveBeenCalledWith({ first_run_language_prompted: true })

    // Idempotent: a second call is a no-op (the first-run window is shown once).
    vi.mocked(repo.patchState).mockClear()
    store.markFirstRunLanguagePrompted()
    expect(repo.patchState).not.toHaveBeenCalled()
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
