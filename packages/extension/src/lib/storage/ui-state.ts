// Device-local sidebar UI state (Story 1.5). NOT synced to the cloud — it is
// not part of the `profiles` table (DD §6); only native_language / hover_to_pause
// / subscription sync. Kept separate from `local:cards` (different lifecycle and
// shape; the cards array maps 1:1 to the Epic 3 POST /cards upload).
export interface UiState {
  sidebar_open: boolean
  current_video_only: boolean
}

export const UI_STATE_SCHEMA_VERSION = 1

// Panel starts collapsed (the toggle handle stays visible so it can be opened)
// and shows all videos by default (UX-DR2).
export const UI_STATE_DEFAULT: UiState = {
  sidebar_open: false,
  current_video_only: false,
}
