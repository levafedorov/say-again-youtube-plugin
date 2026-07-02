// Cached profile view (Story 3.7, AC2/AC8) — the offline read source for a
// registered user's settings + subscription. Written by the worker on every
// successful GET /profile; read back when the backend is unreachable so the UI
// never shows blank/unknown state. Sanitized: NO tokens (NFR13).
//
// "No cached profile yet" is modelled as the storage item being ABSENT (null),
// NOT a default object — a fresh install / signed-out state must be
// distinguishable from a cached free profile (there is no fallback that implies
// "signed in").
export interface CachedProfile {
  native_language: string | null
  hover_to_pause: boolean
  subscription_status: string
  card_limit: number | null
}

export const PROFILE_CACHE_SCHEMA_VERSION = 1
