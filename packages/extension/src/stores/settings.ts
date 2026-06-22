import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as repo from '../lib/storage/settings-repository'

// User preferences (Story 1.6 + 2.2): hover-to-pause + native_language.
// Persisted in chrome.storage.local via the repository (DD §4.4/§4.5) so
// settings survive per-/watch Vue re-mount and browser restarts.
// The native-language picker + first-run prompt are Story 2.4; this store
// exposes the getter/setter so 2.4 can wire up without touching storage.
// For registered users these preferences sync to /profile in Epic 3 (Story 3.7).
export const useSettingsStore = defineStore('settings', () => {
  const hoverToPause = ref(false)
  const nativeLanguage = ref<string | null>(null)

  async function hydrate() {
    const settings = await repo.getSettings()
    hoverToPause.value = settings.hover_to_pause
    nativeLanguage.value = settings.native_language
  }

  // Persist the full record (last-write-wins of one small record). Fire-and-forget
  // — the toggle flips instantly in memory and the write is non-secret local UI
  // state (NFR6, T-26), so we never block the UI on it.
  function persist() {
    repo
      .setSettings({
        hover_to_pause: hoverToPause.value,
        native_language: nativeLanguage.value,
      })
      .catch((err) => console.error('[SayAgain] failed to persist settings', err))
  }

  function setHoverToPause(value: boolean) {
    hoverToPause.value = value
    persist()
  }

  function setNativeLanguage(code: string | null) {
    nativeLanguage.value = code
    persist()
  }

  return { hoverToPause, nativeLanguage, hydrate, setHoverToPause, setNativeLanguage }
})
