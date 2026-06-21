import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as repo from '../lib/storage/settings-repository'

// User preferences (Story 1.6): hover-to-pause now; native_language joins in
// Story 2.4. Persisted in chrome.storage.local via the repository (DD §4.4/§4.5)
// so it survives the per-/watch Vue re-mount and browser restarts (AC 6). This is
// the Settings store — separate from the `ui` store (device-local panel chrome).
// For registered users these preferences sync to /profile in Epic 3 (Story 3.7);
// `local:ui` never syncs.
export const useSettingsStore = defineStore('settings', () => {
  const hoverToPause = ref(false)

  // Restore the persisted setting on mount (AC 6). Re-runs per /watch SPA
  // navigation because the Vue app re-mounts per video.
  async function hydrate() {
    const settings = await repo.getSettings()
    hoverToPause.value = settings.hover_to_pause
  }

  // Persist the full record (last-write-wins of one small record). Fire-and-forget
  // — the toggle flips instantly in memory (immediate effect, AC 5) and the write
  // is non-secret local UI state (NFR6, T-26), so we never block the UI on it.
  function persist() {
    repo
      .setSettings({ hover_to_pause: hoverToPause.value })
      .catch((err) => console.error('[SayAgain] failed to persist settings', err))
  }

  function setHoverToPause(value: boolean) {
    hoverToPause.value = value
    persist()
  }

  return { hoverToPause, hydrate, setHoverToPause }
})
