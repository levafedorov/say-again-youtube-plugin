import { describe, it, expect, afterEach, vi } from 'vitest'

// The Firefox data-collection consent capability (item B4, DD-33 decision 7).
//
// There are two failures here and they are not the same size.
//
//   * Sending on Firefox without the grant is a policy breach against the store the add-on
//     is listed in — Mozilla forbids requiring `technicalAndInteraction`, so analytics is
//     opt-in there by construction.
//   * Silencing CHROME is the expensive one, because it is invisible: no error, no console
//     line, no red test, and the first person to notice is whoever opens a dashboard weeks
//     later and finds it flat. Half the cases below exist only to hold that line.
//
// `browser` is WXT's auto-imported global, which under `environment: 'node'` is a plain
// global — so each case installs the runtime it wants to describe.

import { isAnalyticsCollectionAllowed, ANALYTICS_DATA_COLLECTION } from './data-collection-consent'

/** The Chrome artifact: no `browser_specific_settings` at all (DD-33, decision 3). */
const CHROME_MANIFEST = {
  name: 'SayAgain',
  permissions: ['storage', 'alarms', 'identity'],
  host_permissions: ['*://*.youtube.com/*'],
}

/** The Firefox artifact: the declaration AMO requires, as item A emits it. */
const FIREFOX_MANIFEST = {
  ...CHROME_MANIFEST,
  browser_specific_settings: {
    gecko: {
      id: 'sayagain@say-again.app',
      strict_min_version: '128.0',
      data_collection_permissions: {
        required: ['websiteContent'],
        optional: [
          'authenticationInfo',
          'personallyIdentifyingInfo',
          'browsingActivity',
          'technicalAndInteraction',
        ],
      },
    },
  },
}

function installRuntime(opts: {
  manifest?: unknown
  getManifestThrows?: boolean
  permissions?: unknown
}) {
  ;(globalThis as { browser?: unknown }).browser = {
    runtime: {
      getManifest: () => {
        if (opts.getManifestThrows) throw new Error('extension APIs are not available')
        return opts.manifest
      },
    },
    permissions: opts.permissions,
  }
}

afterEach(() => {
  delete (globalThis as { browser?: unknown }).browser
})

describe('Chrome keeps collecting exactly as it did — the regression to fear', () => {
  it('allows collection when the manifest declares no data-collection permissions', async () => {
    installRuntime({ manifest: CHROME_MANIFEST, permissions: undefined })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })

  it('does not even ask the permissions API — there is nothing to consent to', async () => {
    const getAll = vi.fn(async () => ({ permissions: [], origins: [] }))
    installRuntime({ manifest: CHROME_MANIFEST, permissions: { getAll } })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
    // If this ever starts being called, a Chrome runtime's answer to a question it does not
    // understand becomes load-bearing — which is precisely how a gate silences a browser it
    // was never meant to touch.
    expect(getAll).not.toHaveBeenCalled()
  })

  it('allows collection even when the permissions API is missing entirely', async () => {
    installRuntime({ manifest: CHROME_MANIFEST })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })

  it('allows collection when the permissions API rejects everything it is asked', async () => {
    installRuntime({
      manifest: CHROME_MANIFEST,
      permissions: {
        getAll: async () => {
          throw new Error('Unexpected property: data_collection')
        },
      },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })

  it('allows collection when a browser_specific_settings block exists but declares no data collection', async () => {
    // The state of `main` before this batch: the Chrome manifest carried a stale gecko id
    // and `strict_min_version` and nothing else. It must not be read as a declaration.
    installRuntime({
      manifest: {
        ...CHROME_MANIFEST,
        browser_specific_settings: { gecko: { id: 'say-again@example.com', strict_min_version: '109.0' } },
      },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })
})

describe('Firefox 140+: opt-in, and the opt-in is what decides', () => {
  it('allows collection once the analytics category is granted', async () => {
    installRuntime({
      manifest: FIREFOX_MANIFEST,
      permissions: {
        getAll: async () => ({
          permissions: ['storage'],
          origins: ['*://*.youtube.com/*'],
          data_collection: ['websiteContent', ANALYTICS_DATA_COLLECTION],
        }),
      },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })

  it('refuses while the user has granted other categories but not this one', async () => {
    // The ordinary Firefox install: `websiteContent` is required and therefore granted,
    // `technicalAndInteraction` is optional and therefore not — Mozilla forbids requiring it.
    installRuntime({
      manifest: FIREFOX_MANIFEST,
      permissions: {
        getAll: async () => ({ permissions: [], origins: [], data_collection: ['websiteContent'] }),
      },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(false)
  })

  it('refuses when nothing at all is granted', async () => {
    installRuntime({
      manifest: FIREFOX_MANIFEST,
      permissions: { getAll: async () => ({ permissions: [], origins: [], data_collection: [] }) },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(false)
  })
})

describe('Firefox 128–139: the consent key is inert, so nothing is sent', () => {
  // `data_collection_permissions` is understood from Firefox 140. Below that the browser
  // shows no prompt and reports no grant, so there is no way for the user to consent and no
  // way for us to claim they did. Silence is the correct reading of an inert key.
  it('refuses when the runtime reports no data_collection at all', async () => {
    installRuntime({
      manifest: FIREFOX_MANIFEST,
      permissions: { getAll: async () => ({ permissions: ['storage'], origins: [] }) },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(false)
  })

  it('refuses when the runtime throws rather than answering', async () => {
    installRuntime({
      manifest: FIREFOX_MANIFEST,
      permissions: {
        getAll: async () => {
          throw new Error('this runtime does not know about data collection')
        },
      },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(false)
  })

  it('refuses when data_collection comes back as something other than an array', async () => {
    installRuntime({
      manifest: FIREFOX_MANIFEST,
      permissions: { getAll: async () => ({ data_collection: 'technicalAndInteraction' }) },
    })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(false)
  })

  it('refuses when a declaring build has no permissions API to ask', async () => {
    installRuntime({ manifest: FIREFOX_MANIFEST })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(false)
  })
})

describe('it never throws — the drain is written never to throw either', () => {
  it('allows collection when the manifest cannot be read at all', async () => {
    // Reading the manifest is the FIRST thing it does, and a failure there must not be read
    // as "this build declares data collection". Answering `true` is the pre-existing
    // behaviour, and a runtime this broken is not going to reach the network anyway.
    installRuntime({ getManifestThrows: true })
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })

  it('allows collection when there is no browser global at all', async () => {
    delete (globalThis as { browser?: unknown }).browser
    await expect(isAnalyticsCollectionAllowed()).resolves.toBe(true)
  })
})
