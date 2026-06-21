// User preferences (Story 1.6). This is THE Settings store named by DD §4.4, but
// Story 1.6 ships ONLY `hover_to_pause`. `native_language` is Story 2.4 (Epic 2):
// it will be added to this same shape and `local:settings` item, bumping
// SETTINGS_SCHEMA_VERSION to 2 with an ordered idempotent migration that fills
// `native_language: null` for v1 records. Keeping the shape minimal now avoids
// shipping a dead field.
//
// Separate item from `local:ui` (device-local panel chrome, never synced) and
// `local:cards` (the Epic 3 POST /cards payload). Settings is the only one that
// later (Story 3.7) syncs to the cloud `profiles` row — different lifecycles, so
// the items/stores stay separate (DD §6).
export interface Settings {
  hover_to_pause: boolean
}

export const SETTINGS_SCHEMA_VERSION = 1

// Off default is mandated by SRS §4.6 / DD §4.8 and by AC 1.
export const SETTINGS_DEFAULT: Settings = {
  hover_to_pause: false,
}
