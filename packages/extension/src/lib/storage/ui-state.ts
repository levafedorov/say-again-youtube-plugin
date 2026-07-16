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
}

export const UI_STATE_SCHEMA_VERSION = 2

// Panel starts collapsed (the toggle handle stays visible so it can be opened)
// and shows all videos by default (UX-DR2). The first-capture hint has not been
// dismissed yet on a fresh install (Story 6.2).
export const UI_STATE_DEFAULT: UiState = {
  sidebar_open: false,
  current_video_only: false,
  first_capture_hint_done: false,
}
