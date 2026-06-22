import { storage } from 'wxt/storage'
import { SETTINGS_DEFAULT, SETTINGS_SCHEMA_VERSION, type Settings } from './settings'

// The ONLY module that imports `wxt/storage` for settings — the settings store
// goes through this repository (DD §4.5 repository abstraction). WXT's
// version/migrations runs lazily on first getValue (migrate-before-read, A-12,
// T-25) so every store read sees the latest schema.
const settingsItem = storage.defineItem<Settings>('local:settings', {
  fallback: SETTINGS_DEFAULT,
  version: SETTINGS_SCHEMA_VERSION, // 2 — added native_language (Story 2.2)
  migrations: {
    // v1 is the initial shape — no migration needed for v1 baseline.
    // v2 (Story 2.2): add native_language field, defaulting to null for
    // existing records that lack it.
    2: (old: Record<string, unknown>) => ({ ...old, native_language: null }),
  },
})

export function getSettings(): Promise<Settings> {
  return settingsItem.getValue()
}

export function setSettings(settings: Settings): Promise<void> {
  return settingsItem.setValue(settings)
}
