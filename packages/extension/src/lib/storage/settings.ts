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

// Off default is mandated by SRS §4.6 / DD §4.8 and by AC 1.
export const SETTINGS_DEFAULT: Settings = {
  hover_to_pause: false,
  native_language: null,
}
