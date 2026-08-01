// Device-local sidebar UI state (Story 1.5). NOT synced to the cloud — it is
// not part of the `profiles` table (DD §6); only native_language / hover_to_pause
// / subscription sync. Kept separate from `local:cards` (different lifecycle and
// shape; the cards array maps 1:1 to the Epic 3 POST /cards upload).
export interface UiState {
  sidebar_open: boolean
  current_video_only: boolean
  // Story 6.2 (AC-64): the one-time first-capture coach hint is "done" once the user
  // makes their first save or dismisses it — persisted so it never reappears, on this
  // device, across the per-/watch re-mount and future sessions.
  first_capture_hint_done: boolean
  // Story 6.3 (AC-48 / AC-66): whether the first-run language window has been shown
  // once. After it's shown (and possibly skipped), a later selection with no language
  // opens the capture popup's quiet "Choose language" chip instead of the window
  // again. Persisted so a reload doesn't re-trigger the one-time window.
  first_run_language_prompted: boolean
  // DD-30: whether the cards deck is open — ONE fact with one home, shared by both
  // surfaces. Replaces `cards_panel_open` (v4, watch page) and `dashboard_open`
  // (v5, dashboard); opened on either surface means opened on the other. Persists
  // across reloads and across the per-/watch re-mount, so navigating keeps the deck
  // open if it was open (and closed if it was closed). What stays per-surface is the
  // ENTRY POINT (control-bar button vs right-edge tab) and `current_video_only` —
  // what the deck SHOWS, not whether it is showing.
  deck_open: boolean
}

export const UI_STATE_SCHEMA_VERSION = 6

// Panel starts collapsed (the toggle handle stays visible so it can be opened)
// and shows all videos by default (UX-DR2). The first-capture hint has not been
// dismissed yet, and the first-run language window has not been shown, on a fresh
// install (Stories 6.2 / 6.3). The cards deck starts closed — carried here in its
// own right, not derived by the migration: a fresh install has no stored record, so
// the migration chain never runs for it (wxt's migrate() returns early when the item
// is absent) and this default is the only thing that gives `deck_open` a value.
export const UI_STATE_DEFAULT: UiState = {
  sidebar_open: false,
  current_video_only: false,
  first_capture_hint_done: false,
  first_run_language_prompted: false,
  deck_open: false,
}
