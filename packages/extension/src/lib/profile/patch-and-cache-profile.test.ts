import { describe, it, expect, vi } from 'vitest'
import { patchAndCacheProfile } from './patch-and-cache-profile'
import type { PatchAndCacheProfileDeps } from './patch-and-cache-profile'
import type { CachedProfile } from '../storage/profile-cache'

// ---------------------------------------------------------------------------
// B2 / DW-49, the fourth write of the class DD-29 forbids — the settings
// up-sync (`profile/patch`).
//
// The flow this prevents: Anya, on a paid plan, changes her native language.
// That fires PATCH /profile, and when the answer comes back the worker merges
// the new setting into the cached profile record — a record that also carries
// `subscription_status` and `card_limit`. Anya signs out while the PATCH is in
// flight. Boris signs in on the same machine on a FREE account and the panel
// shows him no card counter, no limit and no Upgrade button — it tells him he
// has a subscription — with Anya's language in his settings. It self-corrects
// once his own profile loads; if he is offline it survives a browser restart.
//
// The sign-out epoch, snapshotted before the PATCH goes out and re-checked
// immediately before the cache write, is what closes it.
//
// Written from the acceptance criteria and the published interface of
// `patch-and-cache-profile`, without reading its body.
// ---------------------------------------------------------------------------

/** What the cache holds before the change: Anya, paid, unlimited cards. */
const CACHED_PAID: CachedProfile = {
  native_language: 'en',
  hover_to_pause: true,
  subscription_status: 'active',
  card_limit: null,
}

/** The settings change Anya makes. */
const PATCH = { native_language: 'ru' }

/** What a correct merge writes: the new language, everything else preserved. */
const MERGED: CachedProfile = {
  native_language: 'ru',
  hover_to_pause: true,
  subscription_status: 'active',
  card_limit: null,
}

function makeDeps(overrides: Partial<PatchAndCacheProfileDeps> = {}): PatchAndCacheProfileDeps {
  return {
    updateProfile: vi.fn(async () => ({ ok: true as const })),
    getCachedProfile: vi.fn(async () => CACHED_PAID as CachedProfile | null),
    setCachedProfile: vi.fn(async () => {}),
    // No sign-out during the up-sync unless a test says otherwise.
    getSignOutEpoch: vi.fn(() => 0),
    ...overrides,
  }
}

describe('patchAndCacheProfile — a sign-out landing mid-up-sync (AC-B2.2)', () => {
  it('sign-out lands while the settings change is being sent: nothing is cached', async () => {
    let epoch = 0
    const deps = makeDeps({
      // Anya presses Sign out while this request is in flight: the epoch moves
      // and the worker clears the session and the profile cache.
      updateProfile: vi.fn(async () => {
        epoch += 1
        return { ok: true as const }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await patchAndCacheProfile(deps, PATCH)

    // Never called at all. Anything written here is the departed account's
    // subscription state going back over what the sign-out just cleared.
    expect(deps.setCachedProfile).not.toHaveBeenCalled()

    // The caller still gets a success: the server really did save the setting.
    // Reporting a failure would be a lie, and the settings store would revert a
    // change that is live on the server.
    expect(result).toEqual({ ok: true })
  })

  it('the negative control: with no sign-out the merge IS cached — and this is what would have leaked', async () => {
    // Same inputs as the test above; the only difference is that the counter
    // does not move. The second half of the expected record — an active
    // subscription and no card limit — is precisely what Boris would have
    // inherited, so this assertion is the one that shows the size of the leak.
    const deps = makeDeps()

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).toHaveBeenCalledTimes(1)
    expect(deps.setCachedProfile).toHaveBeenCalledWith({
      native_language: 'ru',      // the change Anya made
      hover_to_pause: true,       // untouched by the patch, preserved
      subscription_status: 'active', // ← what would have landed on Boris
      card_limit: null,              // ← and this: "unlimited"
    })
    expect(result).toEqual({ ok: true })
  })

  it('sign-out lands after the server answered, while the cache is being read', async () => {
    // A separate window from the one above: the PATCH has already come back and
    // the merge is under way. The check that matters is the one immediately
    // before the write, not one taken when the answer arrived.
    let epoch = 0
    const deps = makeDeps({
      getCachedProfile: vi.fn(async () => {
        epoch += 1
        return CACHED_PAID as CachedProfile | null
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: true })
  })
})

describe('patchAndCacheProfile — the guard keys on a sign-out HAVING HAPPENED (AC-B2.3)', () => {
  it('Anya signs out and Boris signs in before the answer lands: the merge is still dropped', async () => {
    // Boris is signed in by the time the write would happen, so a "is anyone
    // signed in right now?" re-check would wave this through and stamp Anya's
    // paid record onto his device. Only the counter, which moved, catches it.
    let epoch = 5
    const deps = makeDeps({
      updateProfile: vi.fn(async () => {
        epoch += 2 // Anya signs out, Boris signs in, and out and in again
        return { ok: true as const }
      }),
      getSignOutEpoch: () => epoch,
    })

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: true })
  })

  it('sign-outs that happened BEFORE this up-sync do not block it — the snapshot is per-run', async () => {
    // The counter is monotonic and never resets. An implementation comparing it
    // against zero would stop caching settings forever after the session's
    // first sign-out: the user signs back in, changes a setting, and it is
    // never written to the cache again — so every offline read shows the old
    // value and the change looks like it was lost.
    const deps = makeDeps({ getSignOutEpoch: () => 12 })

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).toHaveBeenCalledTimes(1)
    expect(deps.setCachedProfile).toHaveBeenCalledWith(MERGED)
    expect(result).toEqual({ ok: true })
  })
})

describe('patchAndCacheProfile — a failed request is not a dropped write', () => {
  it('the server could not be reached: the failure is returned and nothing is cached', async () => {
    const deps = makeDeps({
      updateProfile: vi.fn(async () => ({ ok: false as const, code: 'network_error' as const })),
    })

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    // The store needs the code to revert the setting and go read-only, so a
    // failure must never be flattened into the guard's silent success.
    expect(result).toEqual({ ok: false, code: 'network_error' })
  })

  it('the server rejected the change: the failure is returned and nothing is cached', async () => {
    const deps = makeDeps({
      updateProfile: vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const })),
    })

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: false, code: 'validation_failed' })
  })
})

describe('patchAndCacheProfile — an empty cache is not something to fill in', () => {
  it('no cached profile (the state a sign-out leaves): nothing is written, and the caller still succeeds', async () => {
    // An empty cache is exactly what a sign-out leaves behind, so this is not a
    // rare edge — it is the same race one step further along. Building a
    // defaults-shaped record here would leak a smaller version of the same
    // thing: Anya's language landing on a `free` record for Boris to read.
    const deps = makeDeps({ getCachedProfile: vi.fn(async () => null) })

    const result = await patchAndCacheProfile(deps, PATCH)

    expect(deps.setCachedProfile).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: true })
  })
})
