// Profile-cache repository (Story 3.7, AC2/AC8): background worker is the SOLE
// owner — only background.ts / the worker sign-out routine import this, never the
// content script or auth page (NFR13, same discipline as auth-session-repository).
// The ONLY module importing `wxt/storage` for the profile cache.
//
// fallback is null: an absent item means "no cached profile" (distinguishable
// from a cached free profile — see profile-cache.ts).
import { storage } from 'wxt/storage'
import {
  PROFILE_CACHE_SCHEMA_VERSION,
  type CachedProfile,
} from './profile-cache'

const profileCacheItem = storage.defineItem<CachedProfile | null>('local:profile-cache', {
  fallback: null,
  version: PROFILE_CACHE_SCHEMA_VERSION,
})

export function getCachedProfile(): Promise<CachedProfile | null> {
  return profileCacheItem.getValue()
}

export function setCachedProfile(profile: CachedProfile): Promise<void> {
  return profileCacheItem.setValue(profile)
}

export function clearCachedProfile(): Promise<void> {
  // Cleared on sign-out (AC8) — a signed-out user has no cloud profile; keeping a
  // stale subscription/settings view would leak across accounts on the device.
  return profileCacheItem.setValue(null)
}
