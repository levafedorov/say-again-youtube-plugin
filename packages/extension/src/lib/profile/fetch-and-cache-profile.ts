// Profile down-sync (Story 3.7 AC1): fetch GET /profile and write the profile cache.
// Pure and injectable, exactly like runSyncPass / runAuthorized / performSignOut — no
// direct storage, no direct fetch, every dependency arrives as an argument. background.ts
// does nothing but wire it (the worker owns the tokens, NFR13).
//
// It lives out here rather than inside the worker entrypoint for one concrete reason:
// entrypoints/background.ts exports only `defineBackground(...)`, so anything defined in
// it is unreachable from a test. The sign-out guard below (DW-49) is half of a
// cross-account leak fix, and a security guard nobody can test is one nobody notices the
// day it is removed.
import type { GetProfileResponse } from '@say-again/shared'
import type { ProfileGetResult } from '../sync/profile-api'
import type { CachedProfile } from '../storage/profile-cache'

export interface FetchAndCacheProfileDeps {
  /** GET /profile, already wrapped in the ONE refresh-aware path (AC7) by the caller —
   *  so an expired token refreshes transparently and the token never leaves the worker. */
  getProfile(): Promise<ProfileGetResult>
  /** Monotonic counter bumped at the START of every sign-out. Snapshotted before the
   *  request; re-read immediately before the cache write. A changed value means a
   *  sign-out landed while the request was in flight and the answer describes an account
   *  that has left. */
  getSignOutEpoch(): number
  setCachedProfile(profile: CachedProfile): Promise<void>
}

// Returns the fresh profile, or null on any failure (non-fatal — the cache stays as-is /
// absent; the next profile/get retries). Safe when signed out: the injected getProfile
// short-circuits to a non-fatal `unauthenticated` result without triggering sign-out.
export async function fetchAndCacheProfile(
  deps: FetchAndCacheProfileDeps,
): Promise<GetProfileResponse | null> {
  const epochAtStart = deps.getSignOutEpoch()
  const result = await deps.getProfile()
  if (!result.ok) return null
  // DW-49: a Sign out that landed while this request was in flight has already cleared
  // the profile cache — writing the answer now would restore the departed account's
  // language, hover-to-pause and subscription state for whoever uses the browser next.
  // Drop only the CACHE write: the caller still legitimately wants the profile it just
  // read for the reply it is composing, so the return value is unchanged.
  if (deps.getSignOutEpoch() === epochAtStart) {
    await deps.setCachedProfile({
      native_language: result.profile.native_language,
      hover_to_pause: result.profile.hover_to_pause,
      subscription_status: result.profile.subscription_status,
      card_limit: result.profile.card_limit,
    })
  }
  return result.profile
}
