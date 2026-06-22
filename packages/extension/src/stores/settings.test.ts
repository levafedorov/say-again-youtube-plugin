import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Settings } from '../lib/storage/settings'

vi.mock('../lib/storage/settings-repository', () => ({
  getSettings: vi.fn(),
  setSettings: vi.fn(() => Promise.resolve()),
}))

import * as repo from '../lib/storage/settings-repository'
import { useSettingsStore } from './settings'

describe('settings store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('hydrate() populates hoverToPause and nativeLanguage from repo.getSettings', async () => {
    const persisted: Settings = { hover_to_pause: true, native_language: 'ru' }
    vi.mocked(repo.getSettings).mockResolvedValue(persisted)

    const store = useSettingsStore()
    await store.hydrate()

    expect(repo.getSettings).toHaveBeenCalledOnce()
    expect(store.hoverToPause).toBe(true)
    expect(store.nativeLanguage).toBe('ru')
  })

  it('hydrate() sets nativeLanguage to null when stored value is null', async () => {
    const persisted: Settings = { hover_to_pause: false, native_language: null }
    vi.mocked(repo.getSettings).mockResolvedValue(persisted)

    const store = useSettingsStore()
    await store.hydrate()

    expect(store.nativeLanguage).toBeNull()
  })

  it('nativeLanguage defaults to null before hydration', () => {
    const store = useSettingsStore()
    expect(store.nativeLanguage).toBeNull()
  })

  it('setHoverToPause() sets the ref and persists the full record', () => {
    const store = useSettingsStore()
    store.setHoverToPause(true)

    expect(store.hoverToPause).toBe(true)
    expect(repo.setSettings).toHaveBeenCalledWith({
      hover_to_pause: true,
      native_language: null,
    })
  })

  it('setHoverToPause(false) persists the full record', () => {
    const store = useSettingsStore()
    store.setHoverToPause(true)
    store.setHoverToPause(false)

    expect(store.hoverToPause).toBe(false)
    expect(repo.setSettings).toHaveBeenLastCalledWith({
      hover_to_pause: false,
      native_language: null,
    })
  })

  it('setNativeLanguage() sets the ref and persists the full record', () => {
    const store = useSettingsStore()
    store.setNativeLanguage('ru')

    expect(store.nativeLanguage).toBe('ru')
    expect(repo.setSettings).toHaveBeenCalledWith({
      hover_to_pause: false,
      native_language: 'ru',
    })
  })

  it('setNativeLanguage(null) clears the language and persists', () => {
    const store = useSettingsStore()
    store.setNativeLanguage('ru')
    store.setNativeLanguage(null)

    expect(store.nativeLanguage).toBeNull()
    expect(repo.setSettings).toHaveBeenLastCalledWith({
      hover_to_pause: false,
      native_language: null,
    })
  })

  it('setNativeLanguage keeps hoverToPause value in persisted record', () => {
    const store = useSettingsStore()
    store.setHoverToPause(true)
    vi.clearAllMocks()
    store.setNativeLanguage('fr')

    expect(repo.setSettings).toHaveBeenCalledWith({
      hover_to_pause: true,
      native_language: 'fr',
    })
  })
})
