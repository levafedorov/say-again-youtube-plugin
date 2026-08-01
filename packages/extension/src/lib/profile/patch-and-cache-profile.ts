// Profile up-sync (Story 3.7 AC3): PATCH /profile, then merge the settings that were
// saved into the cached view. Pure and injectable, the twin of fetch-and-cache-profile.ts
// and the fifth member of the runSyncPass / runAuthorized / performSignOut pattern —
// every dependency arrives as an argument, background.ts does nothing but wire it. The
// token never appears here: `updateProfile` is handed in ALREADY wrapped in the one
// refresh-aware path (AC7), so the worker keeps sole custody of it (NFR13).
//
// It lives out here for the same reason its twin does: entrypoints/background.ts exports
// only `defineBackground(...)`, so a guard written inside it cannot be tested — and the
// guard below (DD-29 / DW-49) protects the most user-visible of the four leaks, one
// account's paid subscription appearing in the next account's panel.
import type { ProfileUpdateRequest } from '@say-again/shared'
import type { CardApiResult } from '../sync/cards-api'
import type { ProfilePatchResponse } from '../messaging/profile-message'
import type { CachedProfile } from '../storage/profile-cache'

export interface PatchAndCacheProfileDeps {
  updateProfile(settings: ProfileUpdateRequest): Promise<CardApiResult>
  getCachedProfile(): Promise<CachedProfile | null>
  setCachedProfile(profile: CachedProfile): Promise<void>
  /** Monotonic counter bumped at the START of every sign-out. Snapshotted before the
   *  request; re-read immediately before the cache write. A changed value means a
   *  sign-out landed while the request was in flight, so the merge below would be
   *  writing a departed account's subscription into a cache that was just cleared. */
  getSignOutEpoch(): number
}

// On success the new settings are merged into the cached view, keeping the webhook-owned
// subscription_status / card_limit that the caller never sends. On failure the code is
// returned so the store reverts and goes read-only (AC4).
export async function patchAndCacheProfile(
  deps: PatchAndCacheProfileDeps,
  settings: { native_language?: string | null; hover_to_pause?: boolean },
): Promise<ProfilePatchResponse> {
  // Snapshot BEFORE the request goes out, not inside its resolution: the exposed window
  // is the whole PATCH round-trip, and a snapshot taken on arrival would cover only the
  // storage read below — a guard in name only.
  const epochAtStart = deps.getSignOutEpoch()
  const result = await deps.updateProfile(settings)
  if (!result.ok) return { ok: false, code: result.code }

  const cached = await deps.getCachedProfile()
  // Two conditions, both load-bearing.
  //
  // `cached` non-null: a null cache is precisely the post-sign-out state, and writing a
  // defaults-shaped record into it would leak a smaller version of the same thing —
  // so when there is nothing cached, nothing is written at all.
  //
  // The epoch unchanged: a sign-out landing anywhere in the window above means this merge
  // would write the DEPARTED account's subscription back into a cache the sign-out just
  // cleared, and the next person to sign in on this machine would be shown a paid plan
  // that is not theirs — for the length of any backend outage, across restarts. Do NOT
  // lean on the sign-out's own cache clear landing first: it happens AFTER a network
  // POST /auth/signout, and the profile-cache repository is plain getValue/setValue with
  // no serialising write queue, so this read-modify-write is genuinely divisible.
  if (cached && deps.getSignOutEpoch() === epochAtStart) {
    await deps.setCachedProfile({
      ...cached,
      native_language:
        settings.native_language !== undefined ? settings.native_language : cached.native_language,
      hover_to_pause:
        settings.hover_to_pause !== undefined ? settings.hover_to_pause : cached.hover_to_pause,
    })
  }

  // Still ok even when the write was dropped: the server really did save the settings,
  // and reporting a failure would be a lie about the account's stored state. Only the
  // local cache write is skipped — that account's panel is gone anyway.
  return { ok: true }
}
