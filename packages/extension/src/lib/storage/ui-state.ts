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
  // Redesign fix: the slide-in cards panel's open/closed state persists across the
  // per-/watch re-mount, so navigating between videos keeps the deck open if it was
  // open (and closed if it was closed).
  cards_panel_open: boolean
  // Story 9.2 (AC-83): the DASHBOARD panel's open/closed state — its own key,
  // deliberately NOT shared with cards_panel_open: a deck left open on a watch page
  // must not surprise-open over the home feed (and vice versa); the two surfaces are
  // entered differently and keep independent state (DD-19). Persists across reloads
  // and SPA navigation among no-video pages.
  dashboard_open: boolean
}

export const UI_STATE_SCHEMA_VERSION = 5

// Panel starts collapsed (the toggle handle stays visible so it can be opened)
// and shows all videos by default (UX-DR2). The first-capture hint has not been
// dismissed yet, and the first-run language window has not been shown, on a fresh
// install (Stories 6.2 / 6.3). The cards panel starts closed.
export const UI_STATE_DEFAULT: UiState = {
  sidebar_open: false,
  current_video_only: false,
  first_capture_hint_done: false,
  first_run_language_prompted: false,
  cards_panel_open: false,
  dashboard_open: false,
}
