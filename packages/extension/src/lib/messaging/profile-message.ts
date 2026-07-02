// Extension-internal profile message contract (NOT in shared/), Story 3.7.
// Separate from auth-message.ts (auth vs profile concerns kept apart; mirrors it).
// The background worker is the sole owner of the tokens + the profile fetch
// (NFR13, DD §4.1): the content-script Settings/Auth stores reach the profile
// ONLY via these messages, never the backend directly.
import type { AuthSession } from '@say-again/shared'
import type { GetProfileResponse } from '@say-again/shared'
import type { CachedProfile } from '../storage/profile-cache'

export type ProfileMessage =
  // store → worker: pull the sanitized profile view (triggers a fresh GET /profile
  // for a signed-in caller; returns the cached view with editable:false offline).
  | { type: 'profile/get' }
  // store → worker: up-sync a settings change (PATCH /profile). Response reports
  // success/failure so the store can revert + go read-only on an offline failure.
  | { type: 'profile/patch'; native_language?: string | null; hover_to_pause?: boolean }

// Sanitized profile view returned by `profile/get` (NFR13 — NO tokens). editable
// is the worker-reported offline signal (AC2/AC4): true when the last profile
// fetch succeeded (or the caller is anonymous), false when it failed with
// network_error/service_unavailable (read from cache).
export type ProfileView = {
  signedIn: boolean
  native_language: string | null
  hover_to_pause: boolean
  subscription_status: string
  card_limit: number | null
  editable: boolean
}

// Response to `profile/patch` — mirrors CardApiResult so the store can branch on
// a network/503 failure (revert + read-only, AC4) vs success.
export type ProfilePatchResponse = { ok: true } | { ok: false; code: string }

const ANONYMOUS_VIEW: ProfileView = {
  signedIn: false,
  native_language: null,
  hover_to_pause: false,
  subscription_status: 'free',
  card_limit: null,
  editable: true,
}

// Pure mapper (mirrors toSessionView) — unit-testable, no I/O. Precedence:
//   - no session → anonymous view (local-only, always editable);
//   - a fresh GET /profile → that view, editable (the worker also writes it to cache);
//   - else a cached view → that view, read-only (offline, AC2/AC4);
//   - else (signed in, no cache, fetch failed) → signedIn, defaults, read-only
//     (the store keeps its current effective values — never blanks, AC2).
export function toProfileView(
  session: AuthSession | null,
  cached: CachedProfile | null,
  fresh: GetProfileResponse | null,
): ProfileView {
  if (!session) return ANONYMOUS_VIEW
  if (fresh) {
    return {
      signedIn: true,
      native_language: fresh.native_language,
      hover_to_pause: fresh.hover_to_pause,
      subscription_status: fresh.subscription_status,
      card_limit: fresh.card_limit,
      editable: true,
    }
  }
  if (cached) {
    return {
      signedIn: true,
      native_language: cached.native_language,
      hover_to_pause: cached.hover_to_pause,
      subscription_status: cached.subscription_status,
      card_limit: cached.card_limit,
      editable: false,
    }
  }
  return {
    signedIn: true,
    native_language: null,
    hover_to_pause: false,
    subscription_status: 'free',
    card_limit: null,
    editable: false,
  }
}
