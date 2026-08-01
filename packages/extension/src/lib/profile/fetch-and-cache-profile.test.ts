import { describe, it, expect, vi } from 'vitest'
import { fetchAndCacheProfile } from './fetch-and-cache-profile'
import type { FetchAndCacheProfileDeps } from './fetch-and-cache-profile'
import type { GetProfileResponse } from '@say-again/shared'

// ---------------------------------------------------------------------------
// B2 / DW-49, the profile half — AC-B2.2.
//
// Same race as the card side, one storage item over: the worker asks the server
// for the profile (tariff + settings), and while that request is in flight the
// user presses Sign out. The sign-out clears `local:profile-cache`. The late
// response then writes the departed account's tariff back into it, where
// nothing removes it — so the next person to sign in on this machine reads
// somebody else's subscription state.
//
// The sign-out EPOCH — a counter bumped at the START of every sign-out — is what
// tells the request that this happened.
//
// Written from the acceptance criteria and the published interface of
// `fetch-and-cache-profile`, without reading its body.
// ---------------------------------------------------------------------------

const PROFILE: GetProfileResponse = {
  native_language: 'ru',
  hover_to_pause: true,
  subscription_status: 'active',
  card_limit: null,
}

function makeDeps(overrides: Partial<FetchAndCacheProfileDeps> = {}): FetchAndCacheProfileDeps {
  return {
    getProfile: vi.fn(async () => ({ ok: true as const, profile: PROFILE })),
    // No sign-out during the request unless a test says otherwise.
    getSignOutEpoch: vi.fn(() => 0),
    setCachedProfile: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('fetchAndCacheProfile — a sign-out landing mid-request (AC-B2.2)', () => {
  it('sign-out lands while the profile is downloading: nothing is cached', async () => {
    let epoch = 0
    const deps = makeDeps({
      // The Sign out lands while this request is in flight: it bumps the epoch
      // and (in the worker) clears the session and the profile cache.
      getProfile: vi.fn(async () => {
        epoch += 1
        return { ok: true as const, profile: PROFILE }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await fetchAndCacheProfile(deps)

    // Never called at all — not "called with something harmless". Any write is
    // this request putting the departed account's state back over what the
    // sign-out just cleared.
    expect(deps.setCachedProfile).not.toHaveBeenCalled()

    // Only the CACHE WRITE is dropped. The caller still legitimately wants the
    // profile it just read, for the reply it is composing.
    expect(result).toEqual(PROFILE)
  })

  it('the negative control: identical inputs with no sign-out DO reach the cache', async () => {
    // The pair that makes the test above mean something — same profile, same
    // call, the only difference is that the counter does not move.
    const deps = makeDeps()

    const result = await fetchAndCacheProfile(deps)

    expect(deps.setCachedProfile).toHaveBeenCalledTimes(1)
    expect(deps.setCachedProfile).toHaveBeenCalledWith({
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'active',
      card_limit: null,
    })
    expect(result).toEqual(PROFILE)
  })
})

describe('fetchAndCacheProfile — the guard keys on a sign-out HAVING HAPPENED (AC-B2.3)', () => {
  it('signed out and immediately signed in as ANOTHER account: the departed profile is still dropped', async () => {
    // A session exists again by the time the write would happen, so a plain
    // "is anyone signed in right now?" re-check would wave this through and
    // stamp user-1's tariff onto user-2's device state. Only the counter,
    // which moved, catches it.
    let epoch = 3
    const deps = makeDeps({
      getProfile: vi.fn(async () => {
        epoch += 2 // signed out, signed in as user-2, signed out and in again
        return { ok: true as const, profile: PROFILE }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await fetchAndCacheProfile(deps)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toEqual(PROFILE)
  })

  it('sign-outs that happened BEFORE this request do not block it — the snapshot is per-request', async () => {
    // The counter is monotonic and never resets. An implementation comparing it
    // against zero would stop caching the profile forever after the session's
    // first sign-out: the user signs back in and their tariff is never cached
    // again, so every offline read shows unknown state.
    const deps = makeDeps({ getSignOutEpoch: () => 9 })

    const result = await fetchAndCacheProfile(deps)

    expect(deps.setCachedProfile).toHaveBeenCalledTimes(1)
    expect(deps.setCachedProfile).toHaveBeenCalledWith({
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'active',
      card_limit: null,
    })
    expect(result).toEqual(PROFILE)
  })
})

describe('fetchAndCacheProfile — a failed request is not a dropped write', () => {
  it('the server could not be reached: nothing cached, null returned, counter untouched', async () => {
    const deps = makeDeps({
      getProfile: vi.fn(async () => ({ ok: false as const, code: 'network_error' as const })),
    })

    const result = await fetchAndCacheProfile(deps)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toBeNull()
  })

  it('the server rejected the request: nothing cached, null returned', async () => {
    const deps = makeDeps({
      getProfile: vi.fn(async () => ({ ok: false as const, code: 'unauthenticated' as const })),
    })

    const result = await fetchAndCacheProfile(deps)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toBeNull()
  })
})
