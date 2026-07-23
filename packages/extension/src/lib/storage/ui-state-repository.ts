import { storage } from 'wxt/storage'
import { UI_STATE_DEFAULT, UI_STATE_SCHEMA_VERSION, type UiState } from './ui-state'

// The ONLY module that imports `wxt/storage` for UI state — the ui store goes
// through this repository (DD §4.5 repository abstraction), mirroring
// cards-repository.ts. WXT's version/migrations runs lazily on first getValue,
// so any future migration runs before the store reads (migrate-before-read, A-12).
const uiItem = storage.defineItem<UiState>('local:ui', {
  fallback: UI_STATE_DEFAULT,
  version: UI_STATE_SCHEMA_VERSION, // 5 — added dashboard_open (Story 9.2)
  migrations: {
    // v2 (Story 6.2): add first_capture_hint_done. Existing installs default to
    // false; the store's mount-time watcher then marks it done immediately for any
    // user who already has saved cards, so returning users never see the hint.
    2: (old: Record<string, unknown>) => ({ ...old, first_capture_hint_done: false }),
    // v3 (Story 6.3): add first_run_language_prompted. Existing installs default to
    // false — the first-run language window shows on their next no-language selection
    // (harmless; it's the same one-time onboarding a fresh install gets).
    3: (old: Record<string, unknown>) => ({ ...old, first_run_language_prompted: false }),
    // v4 (redesign): add cards_panel_open (persist the deck open/closed across nav).
    4: (old: Record<string, unknown>) => ({ ...old, cards_panel_open: false }),
    // v5 (Story 9.2): add dashboard_open — the dashboard deck's own persisted
    // open/closed state, independent of the watch-page panel's (DD-19).
    5: (old: Record<string, unknown>) => ({ ...old, dashboard_open: false }),
  },
})

export function getState(): Promise<UiState> {
  return uiItem.getValue()
}

export function setState(state: UiState): Promise<void> {
  return uiItem.setValue(state)
}
