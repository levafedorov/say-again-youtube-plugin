import { storage } from 'wxt/storage'
import { SETTINGS_DEFAULT, SETTINGS_SCHEMA_VERSION, type Settings } from './settings'

// The ONLY module that imports `wxt/storage` for settings — the settings store
// goes through this repository (DD §4.5 repository abstraction), mirroring
// ui-state-repository.ts. WXT's version/migrations runs lazily on first getValue,
// so any future migration (Story 2.4's native_language) runs before the store
// reads (migrate-before-read, A-12, T-25).
const settingsItem = storage.defineItem<Settings>('local:settings', {
  fallback: SETTINGS_DEFAULT,
  version: SETTINGS_SCHEMA_VERSION, // 1 — baseline; no migrations yet
  migrations: {
    // v1 is the initial shape — no migration steps yet.
  },
})

export function getSettings(): Promise<Settings> {
  return settingsItem.getValue()
}

export function setSettings(settings: Settings): Promise<void> {
  return settingsItem.setValue(settings)
}
