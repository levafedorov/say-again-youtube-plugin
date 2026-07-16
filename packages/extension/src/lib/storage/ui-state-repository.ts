import { storage } from 'wxt/storage'
import { UI_STATE_DEFAULT, UI_STATE_SCHEMA_VERSION, type UiState } from './ui-state'

// The ONLY module that imports `wxt/storage` for UI state — the ui store goes
// through this repository (DD §4.5 repository abstraction), mirroring
// cards-repository.ts. WXT's version/migrations runs lazily on first getValue,
// so any future migration runs before the store reads (migrate-before-read, A-12).
const uiItem = storage.defineItem<UiState>('local:ui', {
  fallback: UI_STATE_DEFAULT,
  version: UI_STATE_SCHEMA_VERSION, // 2 — added first_capture_hint_done (Story 6.2)
  migrations: {
    // v2 (Story 6.2): add first_capture_hint_done. Existing installs default to
    // false; the store's mount-time watcher then marks it done immediately for any
    // user who already has saved cards, so returning users never see the hint.
    2: (old: Record<string, unknown>) => ({ ...old, first_capture_hint_done: false }),
  },
})

export function getState(): Promise<UiState> {
  return uiItem.getValue()
}

export function setState(state: UiState): Promise<void> {
  return uiItem.setValue(state)
}
