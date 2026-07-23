// User preferences (Story 1.6). DD §4.4 Settings store.
// Story 2.2 adds `native_language` (the data layer: field, default, v2
// migration). The searchable picker + first-run prompt that *sets* it are
// Story 2.4. Separate item from `local:ui` (device-local panel chrome) and
// `local:cards`. Settings syncs to /profile in Epic 3 (Story 3.7).
export interface Settings {
  hover_to_pause: boolean
  native_language: string | null
}

export const SETTINGS_SCHEMA_VERSION = 2

// Redesign default (Story 6.2, AC-63 / UX-DR-12): hover-to-pause is ON by default
// on a fresh install — the rolling subtitle line moves, so pausing on hover is what
// makes a phrase selectable. This is the fallback for an ABSENT record only; an
// anonymous user who has explicitly toggled it keeps their stored value, and a
// registered user's value comes from their /profile (Epic 3.7), untouched here.
// (Supersedes the pre-redesign Off default that SRS §4.6 / DD §4.8 / AC 1 mandated.)
export const SETTINGS_DEFAULT: Settings = {
  hover_to_pause: true,
  native_language: null,
}
