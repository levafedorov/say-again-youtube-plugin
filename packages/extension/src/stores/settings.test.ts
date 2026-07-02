import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Settings } from '../lib/storage/settings'
import type { ProfileView, ProfilePatchResponse } from '../lib/messaging/profile-message'

vi.mock('../lib/storage/settings-repository', () => ({
  getSettings: vi.fn(),
  setSettings: vi.fn(() => Promise.resolve()),
}))

vi.mock('../lib/messaging/profile-client', () => ({
  getProfileView: vi.fn(),
  patchProfile: vi.fn(() => Promise.resolve({ ok: true })),
}))

import * as repo from '../lib/storage/settings-repository'
import * as profileClient from '../lib/messaging/profile-client'
import { useSettingsStore } from './settings'

const ANON_VIEW: ProfileView = {
  signedIn: false,
  native_language: null,
  hover_to_pause: false,
  subscription_status: 'free',
  card_limit: null,
  editable: true,
}

function signedInView(overrides: Partial<ProfileView> = {}): ProfileView {
  return {
    signedIn: true,
    native_language: 'ru',
    hover_to_pause: true,
    subscription_status: 'free',
    card_limit: 100,
    editable: true,
    ...overrides,
  }
}

describe('settings store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(profileClient.getProfileView).mockResolvedValue(ANON_VIEW)
  })

  describe('anonymous (local-only, AC12 no regression)', () => {
    it('hydrate() populates from repo.getSettings when signed out', async () => {
      const persisted: Settings = { hover_to_pause: true, native_language: 'ru' }
      vi.mocked(repo.getSettings).mockResolvedValue(persisted)

      const store = useSettingsStore()
      await store.hydrate()

      expect(repo.getSettings).toHaveBeenCalledOnce()
      expect(store.signedIn).toBe(false)
      expect(store.editable).toBe(true)
      expect(store.hoverToPause).toBe(true)
      expect(store.nativeLanguage).toBe('ru')
    })

    it('setHoverToPause() persists locally and does NOT patch the cloud', async () => {
      const store = useSettingsStore()
      await store.setHoverToPause(true)

      expect(store.hoverToPause).toBe(true)
      expect(repo.setSettings).toHaveBeenCalledWith({ hover_to_pause: true, native_language: null })
      expect(profileClient.patchProfile).not.toHaveBeenCalled()
    })

    it('setNativeLanguage() persists locally and does NOT patch the cloud', async () => {
      const store = useSettingsStore()
      await store.setNativeLanguage('fr')

      expect(store.nativeLanguage).toBe('fr')
      expect(repo.setSettings).toHaveBeenCalledWith({ hover_to_pause: false, native_language: 'fr' })
      expect(profileClient.patchProfile).not.toHaveBeenCalled()
    })
  })

  describe('registered (cloud source, AC1/AC3/AC4)', () => {
    it('hydrate() populates from the profile view (not local)', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(
        signedInView({ native_language: 'en', hover_to_pause: true, editable: true }),
      )
      const store = useSettingsStore()
      await store.hydrate()

      expect(store.signedIn).toBe(true)
      expect(store.editable).toBe(true)
      expect(store.hoverToPause).toBe(true)
      expect(store.nativeLanguage).toBe('en')
      expect(repo.getSettings).not.toHaveBeenCalled()
    })

    it('hydrate() applies the null default for a null cloud native_language', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(
        signedInView({ native_language: null, hover_to_pause: false }),
      )
      const store = useSettingsStore()
      await store.hydrate()
      expect(store.nativeLanguage).toBeNull()
      expect(store.hoverToPause).toBe(false)
    })

    it('editable reflects the view (offline → read-only, AC4)', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(signedInView({ editable: false }))
      const store = useSettingsStore()
      await store.hydrate()
      expect(store.editable).toBe(false)
    })

    it('setHoverToPause() applies locally then PATCHes the cloud (AC3), no local write', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(signedInView())
      const store = useSettingsStore()
      await store.hydrate()
      await store.setHoverToPause(false)

      expect(store.hoverToPause).toBe(false)
      expect(profileClient.patchProfile).toHaveBeenCalledWith({ native_language: 'ru', hover_to_pause: false })
      expect(repo.setSettings).not.toHaveBeenCalled()
    })

    it('a failed PATCH (network) reverts the optimistic change and goes read-only (AC4)', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(
        signedInView({ hover_to_pause: true, native_language: 'ru' }),
      )
      vi.mocked(profileClient.patchProfile).mockResolvedValue({ ok: false, code: 'network_error' })
      const store = useSettingsStore()
      await store.hydrate()
      await store.setHoverToPause(false)

      expect(store.hoverToPause).toBe(true) // reverted
      expect(store.editable).toBe(false)
    })

    it('ignores a second edit while a PATCH is still in flight (single-flight, no bounce)', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(signedInView({ hover_to_pause: false }))
      let resolvePatch!: (v: ProfilePatchResponse) => void
      vi.mocked(profileClient.patchProfile).mockReturnValue(
        new Promise((r) => { resolvePatch = r }),
      )
      const store = useSettingsStore()
      await store.hydrate()

      const first = store.setHoverToPause(true) // starts the PATCH; now in flight
      await store.setHoverToPause(false) // ignored while patching — no second PATCH
      expect(store.hoverToPause).toBe(true)
      expect(profileClient.patchProfile).toHaveBeenCalledTimes(1)

      resolvePatch({ ok: true })
      await first
    })

    it('a failed PATCH (503) reverts a native_language change and goes read-only (AC4)', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(
        signedInView({ native_language: 'ru' }),
      )
      vi.mocked(profileClient.patchProfile).mockResolvedValue({ ok: false, code: 'service_unavailable' })
      const store = useSettingsStore()
      await store.hydrate()
      await store.setNativeLanguage('en')

      expect(store.nativeLanguage).toBe('ru') // reverted
      expect(store.editable).toBe(false)
    })

    it('a non-offline PATCH failure reverts but stays editable (retryable)', async () => {
      // Any !ok code (not just network/503) must revert the optimistic value so the
      // store never shows an unsaved setting; a non-offline code keeps controls
      // editable so the user can retry.
      vi.mocked(profileClient.getProfileView).mockResolvedValue(
        signedInView({ hover_to_pause: true }),
      )
      vi.mocked(profileClient.patchProfile).mockResolvedValue({ ok: false, code: 'internal' })
      const store = useSettingsStore()
      await store.hydrate()
      await store.setHoverToPause(false)

      expect(store.hoverToPause).toBe(true) // reverted
      expect(store.editable).toBe(true) // NOT read-only — retryable
    })

    it('a rejected PATCH (worker unreachable) reverts + read-only and does not throw', async () => {
      // MV3 worker asleep → sendMessage rejects. The revert must still run and the
      // rejection must be swallowed (no unhandled rejection out of setHoverToPause).
      vi.mocked(profileClient.getProfileView).mockResolvedValue(
        signedInView({ hover_to_pause: true }),
      )
      vi.mocked(profileClient.patchProfile).mockRejectedValue(new Error('Receiving end does not exist'))
      const store = useSettingsStore()
      await store.hydrate()

      await expect(store.setHoverToPause(false)).resolves.toBeUndefined() // no throw
      expect(store.hoverToPause).toBe(true) // reverted
      expect(store.editable).toBe(false)
    })

    it('hydrate() is skipped while a PATCH is in flight so it cannot clobber the edit', async () => {
      vi.mocked(profileClient.getProfileView).mockResolvedValue(signedInView({ hover_to_pause: false }))
      let resolvePatch!: (v: ProfilePatchResponse) => void
      vi.mocked(profileClient.patchProfile).mockReturnValue(
        new Promise((r) => { resolvePatch = r }),
      )
      const store = useSettingsStore()
      await store.hydrate()

      const push = store.setHoverToPause(true) // PATCH now in flight; cloud still holds false
      // A concurrent hydrate (panel open / session-changed) would fetch the OLD value.
      await store.hydrate()
      expect(store.hoverToPause).toBe(true) // NOT clobbered back to false
      expect(profileClient.getProfileView).toHaveBeenCalledTimes(1) // the in-flight hydrate was skipped

      resolvePatch({ ok: true })
      await push
    })
  })

  it('nativeLanguage defaults to null before hydration', () => {
    const store = useSettingsStore()
    expect(store.nativeLanguage).toBeNull()
    expect(store.editable).toBe(true)
    expect(store.signedIn).toBe(false)
  })
})
