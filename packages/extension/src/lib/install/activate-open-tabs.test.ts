/**
 * AC-111 / FR43 / A-24 / DD-34 — "installed, the toolbar switch reads ON, and nothing happens
 * until the page is reloaded", because Chrome injects a `content_scripts` entry only into
 * documents that begin loading AFTER the install or update.
 *
 * WRITTEN WITHOUT READING `activate-open-tabs.ts` OR THE `onInstalled` WIRING (DEV_RULES §13.6).
 * Everything below comes from the batch journal's acceptance and its fixed public interface, from
 * DD-34, and from the *built* manifests (`.output/chrome-mv3` and `.output/firefox-mv3`), which are
 * a contract rather than an implementation. The module is *called*, never read.
 *
 * WHAT THE DEFECT WAS, because every assertion here is aimed at it. Chrome injects a
 * `content_scripts` entry only into documents that begin loading AFTER an install or an update. A
 * YouTube tab the user already had open therefore holds no SayAgain code at all — no strip, no deck
 * tab, and no `storage.onChanged` watch, which is why the toolbar switch does nothing there either.
 * The cure is the worker injecting every declared content script into the already-open matching
 * tabs, MAIN world before ISOLATED.
 *
 * WHY THESE PARTICULAR CHECKS. Each one guards a failure that is SILENT — no exception, no console
 * line, nothing the user can report except "it does not work". That is the property the whole item
 * has: the original defect sat for months under a green suite.
 *
 *   • the ORDER of the two injections, per tab, awaited — get it backwards and the forced
 *     `/api/timedtext` re-request is fetched into an unpatched page, so the strip stays empty for
 *     the life of that tab and nothing errors. A test that merely counted the two calls would pass
 *     on the broken version, so the order itself is asserted, and so is the *awaiting*.
 *   • an ABSENT `world` read as ISOLATED — the built manifest genuinely omits `world` on the app's
 *     entry (verified below against `.output/`), so this default is load-bearing, not defensive.
 *   • the match-pattern union, DEDUPLICATED, and an EMPTY union querying nothing — both manifest
 *     entries carry the same `*://*.youtube.com/*`, and `tabs.query({ url: [] })` means *no filter*,
 *     which would hand us every tab in the browser. That is what keeps AC-111's "a tab that is not
 *     YouTube is untouched" true.
 *   • a tab with no id, and a per-tab rejection — isolated to their own tab, reported through
 *     `onError`, with the returned promise never rejecting. A throw out of the `onInstalled`
 *     listener would abandon every tab after the failing one, and nothing would say so.
 *   • the three counts, and the invariant `tabsSeen === tabsActivated + tabsFailed`, so a silent
 *     shortfall is not representable.
 *
 * WHAT IS NOT HERE, deliberately (DD-34, "what a test can honestly prove"): that `onInstalled`
 * fires at all and carries `install` / `update`. No unit test can dispatch it and Playwright cannot
 * install or update an extension (`DW-90`). That binding is a manual check-list step, and a test
 * pretending to cover it would be worse than the gap.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  activateOpenTabs,
  type ActivateOpenTabsResult,
  type DeclaredContentScript,
} from './activate-open-tabs'

// ── the shape the real manifest has, copied from the built artifact ───────────
//
// Read out of `.output/chrome-mv3/manifest.json` and `.output/firefox-mv3/manifest.json` (identical
// in this respect, 2026-08-06). Note what it does and does not say: the app's entry declares NO
// `world` key, and both entries declare the SAME match pattern. Those two facts are why the default
// and the dedup below are behaviours and not decoration. That the artifact still looks like this is
// held by `build-targets.acceptance.test.ts`, which this file deliberately does not duplicate.
const APP_ENTRY: DeclaredContentScript = {
  matches: ['*://*.youtube.com/*'],
  js: ['content-scripts/content.js'],
  // no `world` — the manifest's own default is ISOLATED
}

const SNIFFER_ENTRY: DeclaredContentScript = {
  matches: ['*://*.youtube.com/*'],
  js: ['content-scripts/timedtext-sniffer.js'],
  world: 'MAIN',
}

/** As WXT emits them: the isolated app FIRST, the MAIN-world sniffer SECOND. */
const MANIFEST: DeclaredContentScript[] = [APP_ENTRY, SNIFFER_ENTRY]

// ── harness ──────────────────────────────────────────────────────────────────

interface Injection {
  tabId: number
  files: string[]
  world: 'MAIN' | 'ISOLATED'
}

interface Deferred {
  promise: Promise<void>
  resolve: () => void
  reject: (err: unknown) => void
}

function deferred(): Deferred {
  let resolve!: () => void
  let reject!: (err: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res()
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Lets every already-queued microtask run, without granting the code under test more time. */
const settle = () => new Promise<void>((res) => setTimeout(res, 0))

interface Harness {
  queryTabs: ReturnType<typeof vi.fn>
  injections: Injection[]
  /** `tabId:WORLD` per injection, in the order the seam asked for them. */
  order: string[]
  errors: Array<{ err: unknown; tabId: number | undefined }>
  run: () => Promise<ActivateOpenTabsResult>
}

function harness(options: {
  scripts?: DeclaredContentScript[]
  tabs?: Array<{ id?: number }>
  inject?: (injection: Injection) => Promise<void>
}): Harness {
  const injections: Injection[] = []
  const order: string[] = []
  const errors: Array<{ err: unknown; tabId: number | undefined }> = []
  const queryTabs = vi.fn(async () => options.tabs ?? [])

  const run = () =>
    activateOpenTabs({
      getContentScripts: () => options.scripts ?? MANIFEST,
      queryTabs: queryTabs as unknown as (patterns: string[]) => Promise<Array<{ id?: number }>>,
      injectScript: (injection) => {
        injections.push(injection)
        order.push(`${injection.tabId}:${injection.world}`)
        return options.inject ? options.inject(injection) : Promise.resolve()
      },
      onError: (err, tabId) => errors.push({ err, tabId }),
    })

  return { queryTabs, injections, order, errors, run }
}

/**
 * The invariant, asserted after EVERY scenario in this file rather than in one test of its own. A
 * tab that was seen and neither activated nor failed is a tab nobody will ever hear about again —
 * the exact shape of the defect this item exists to fix, one level up.
 */
function expectCountsAddUp(result: ActivateOpenTabsResult) {
  expect(
    result.tabsActivated + result.tabsFailed,
    `tabsSeen (${result.tabsSeen}) must equal tabsActivated (${result.tabsActivated}) + ` +
      `tabsFailed (${result.tabsFailed}) — a tab counted as seen and as neither is a tab that ` +
      `was silently dropped`,
  ).toBe(result.tabsSeen)
}

const patternsPassedTo = (h: Harness): string[] => h.queryTabs.mock.calls[0]?.[0] as string[]

// ── the ordering, which is the whole design (DD-34) ──────────────────────────

describe('the MAIN-world sniffer is injected before the isolated app, in every tab', () => {
  it('injects the sniffer first and the app second, even though the manifest lists the app first', async () => {
    // The order is NOT the manifest's order, and that is the point: the sniffer must have patched
    // `window.fetch`/`XMLHttpRequest` before anything asks the player for captions. Reversed, the
    // user opens the tab, sees the deck tab appear, and the subtitle strip never fills — with no
    // error anywhere to explain it.
    const h = harness({ tabs: [{ id: 7 }] })

    const result = await h.run()

    expect(h.order).toEqual(['7:MAIN', '7:ISOLATED'])
    expect(h.injections[0]!.files).toEqual(['content-scripts/timedtext-sniffer.js'])
    expect(h.injections[1]!.files).toEqual(['content-scripts/content.js'])
    expectCountsAddUp(result)
  })

  it('waits for the sniffer injection to finish before starting the app’s — ordered, not merely issued in order', async () => {
    // Issuing both in the right order without awaiting the first buys nothing: `executeScript`
    // resolves when the script has RUN, and until it has, the page's `fetch` is unpatched. So the
    // MAIN injection is held open here and the ISOLATED one must not have been asked for yet.
    const gate = deferred()
    const h = harness({
      tabs: [{ id: 7 }],
      inject: (injection) => (injection.world === 'MAIN' ? gate.promise : Promise.resolve()),
    })

    const running = h.run()
    await settle()

    expect(
      h.order,
      'the app was injected while the sniffer injection was still in flight — on a real page that ' +
        'is a forced caption re-request into an unpatched document',
    ).toEqual(['7:MAIN'])

    gate.resolve()
    const result = await running

    expect(h.order).toEqual(['7:MAIN', '7:ISOLATED'])
    expectCountsAddUp(result)
  })

  it('keeps the order per tab when several tabs are open', async () => {
    const h = harness({ tabs: [{ id: 1 }, { id: 2 }, { id: 3 }] })

    const result = await h.run()

    for (const tabId of [1, 2, 3]) {
      const forTab = h.order.filter((entry) => entry.startsWith(`${tabId}:`))
      expect(forTab, `tab ${tabId} was activated out of order`).toEqual([
        `${tabId}:MAIN`,
        `${tabId}:ISOLATED`,
      ])
    }
    expect(result).toEqual({ tabsSeen: 3, tabsActivated: 3, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('does not serialise the tabs behind each other — one stuck tab must not hold up the rest', async () => {
    // DD-34: "Across tabs they run in parallel — the ordering rule is about one document". The
    // failure this guards is a user with five YouTube tabs open, one of them wedged (a page that
    // never finishes loading), and the other four never activated, silently.
    const gate = deferred()
    const h = harness({
      tabs: [{ id: 1 }, { id: 2 }],
      inject: (injection) =>
        injection.tabId === 1 && injection.world === 'MAIN' ? gate.promise : Promise.resolve(),
    })

    const running = h.run()
    await settle()

    expect(
      h.order.filter((entry) => entry.startsWith('2:')),
      'tab 2 waited for tab 1 — the tabs are serialised',
    ).toEqual(['2:MAIN', '2:ISOLATED'])

    gate.resolve()
    expectCountsAddUp(await running)
  })
})

// ── the manifest's own default for `world` ───────────────────────────────────

describe('an entry that declares no `world` is treated as ISOLATED', () => {
  it('injects the app entry with world ISOLATED although the manifest names no world at all', async () => {
    // Verified against the built artifact: WXT emits the app's `content_scripts` entry with `js` and
    // `matches` and no `world` key. Read as anything but ISOLATED, the app would be injected into
    // the page's own world, where `browser.*` does not exist — no storage, no messaging, no auth,
    // and a page-visible exception rather than a working tab.
    const h = harness({ scripts: [APP_ENTRY], tabs: [{ id: 4 }] })

    const result = await h.run()

    expect(h.injections).toEqual([
      { tabId: 4, files: ['content-scripts/content.js'], world: 'ISOLATED' },
    ])
    expectCountsAddUp(result)
  })

  it('classifies an absent world as ISOLATED for ordering too — it goes after every MAIN entry', async () => {
    const h = harness({ scripts: [APP_ENTRY, SNIFFER_ENTRY], tabs: [{ id: 4 }] })

    await h.run()

    expect(h.order).toEqual(['4:MAIN', '4:ISOLATED'])
  })
})

// ── which tabs are asked for (AC-111: a tab that is not YouTube is untouched) ─

describe('the tabs asked for are exactly the ones our own content scripts match', () => {
  it('hands `queryTabs` the union of the manifest’s match patterns, deduplicated', async () => {
    // Both real entries carry the same pattern. Passed through twice, Chrome would answer with the
    // same tab twice and the tab would be injected twice — a teardown-and-remount the user sees as
    // the strip and deck tab flickering away and back.
    const h = harness({ tabs: [] })

    await h.run()

    expect(h.queryTabs).toHaveBeenCalledTimes(1)
    expect(patternsPassedTo(h)).toEqual(['*://*.youtube.com/*'])
  })

  it('keeps every distinct pattern when the entries differ, losing none', async () => {
    const h = harness({
      scripts: [
        { js: ['a.js'], matches: ['*://*.youtube.com/*', 'https://m.youtube.com/*'] },
        { js: ['b.js'], matches: ['*://*.youtube.com/*'], world: 'MAIN' },
        { js: ['c.js'], matches: ['https://music.youtube.com/*'] },
      ],
      tabs: [],
    })

    await h.run()

    expect([...patternsPassedTo(h)].sort()).toEqual(
      ['*://*.youtube.com/*', 'https://m.youtube.com/*', 'https://music.youtube.com/*'].sort(),
    )
  })

  it('asks for NO tabs at all when the manifest yields no patterns', async () => {
    // The one that protects every non-YouTube tab in the browser. `tabs.query({ url: [] })` is not
    // "no tabs" — an empty filter matches EVERYTHING, so a manifest we failed to read would have us
    // injecting our content scripts into the user's bank tab. Silent, and a security incident.
    for (const scripts of [
      [] as DeclaredContentScript[],
      [{ js: ['a.js'] }],
      [{ js: ['a.js'], matches: [] }],
      [{ js: ['a.js'], matches: [] }, { js: ['b.js'], matches: [], world: 'MAIN' as const }],
    ]) {
      const h = harness({ scripts, tabs: [{ id: 9 }] })

      const result = await h.run()

      expect(h.queryTabs, `queryTabs was called for ${JSON.stringify(scripts)}`).not.toHaveBeenCalled()
      expect(h.injections).toEqual([])
      expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
      expect(h.errors).toEqual([])
      expectCountsAddUp(result)
    }
  })

  it('injects nothing for an entry that names no files, rather than an empty file list', async () => {
    // `js` is optional in the fixed interface, and `executeScript` with `files: []` throws. An entry
    // that only carried CSS would otherwise turn one tab's activation into a failure.
    const h = harness({
      scripts: [{ matches: ['*://*.youtube.com/*'] }, SNIFFER_ENTRY],
      tabs: [{ id: 5 }],
    })

    const result = await h.run()

    expect(h.injections).toEqual([
      { tabId: 5, files: ['content-scripts/timedtext-sniffer.js'], world: 'MAIN' },
    ])
    expect(result).toEqual({ tabsSeen: 1, tabsActivated: 1, tabsFailed: 0 })
    expectCountsAddUp(result)
  })
})

// ── failure is per tab, and never fatal ──────────────────────────────────────

describe('one tab going wrong costs that tab and nothing else', () => {
  it('reports a tab with no id through onError, injects nothing into it, and activates the others', async () => {
    // A tab can be answered without an id (a devtools tab, a tab closing as we ask). `onError`'s
    // second argument is typed `number | undefined` for exactly this case, so it is reported rather
    // than dropped — and it is counted, because a tab silently neither activated nor failed is how
    // this whole item's defect looked from the outside.
    const h = harness({ tabs: [{ id: 1 }, {}, { id: 3 }] })

    const result = await h.run()

    // Per tab rather than as one list: the tabs run in parallel, so how their injections interleave
    // with each other is not a promise and must not be asserted as one.
    expect(h.order.filter((e) => e.startsWith('1:'))).toEqual(['1:MAIN', '1:ISOLATED'])
    expect(h.order.filter((e) => e.startsWith('3:'))).toEqual(['3:MAIN', '3:ISOLATED'])
    expect(h.injections).toHaveLength(4)
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]!.tabId).toBeUndefined()
    expect(result).toEqual({ tabsSeen: 3, tabsActivated: 2, tabsFailed: 1 })
    expectCountsAddUp(result)
  })

  it('counts a tab whose injection rejects as failed, keeps the other tabs, and never rejects itself', async () => {
    // The everyday case DD-34 names: "a tab may close mid-injection". If that threw out of the
    // `onInstalled` listener, every tab after it would be abandoned — and the user would see one
    // working tab and three dead ones with no way to tell why.
    const boom = new Error('No tab with id: 2.')
    const h = harness({
      tabs: [{ id: 1 }, { id: 2 }, { id: 3 }],
      inject: (injection) => (injection.tabId === 2 ? Promise.reject(boom) : Promise.resolve()),
    })

    const result = await h.run()

    expect(h.order.filter((e) => e.startsWith('1:'))).toEqual(['1:MAIN', '1:ISOLATED'])
    expect(h.order.filter((e) => e.startsWith('3:'))).toEqual(['3:MAIN', '3:ISOLATED'])
    expect(h.errors).toEqual([{ err: boom, tabId: 2 }])
    expect(result).toEqual({ tabsSeen: 3, tabsActivated: 2, tabsFailed: 1 })
    expectCountsAddUp(result)
  })

  it('does not inject the app into a tab whose sniffer injection failed', async () => {
    // DERIVED FROM DD-34's ordering rationale rather than stated in it, and flagged as such: the
    // reason MAIN goes first is that the isolated app's forced caption re-request must land in a
    // patched page. A tab where the sniffer never arrived is precisely the tab where the app would
    // issue that request into an unpatched document — "the strip stays empty for the life of the tab
    // with no error anywhere". Counting the tab as failed and stopping is the honest outcome.
    const h = harness({
      tabs: [{ id: 8 }],
      inject: (injection) =>
        injection.world === 'MAIN' ? Promise.reject(new Error('frame removed')) : Promise.resolve(),
    })

    const result = await h.run()

    expect(h.order).toEqual(['8:MAIN'])
    expect(result).toEqual({ tabsSeen: 1, tabsActivated: 0, tabsFailed: 1 })
    expectCountsAddUp(result)
  })

  it('survives `queryTabs` itself failing — no tab is activated and nothing is thrown at the worker', async () => {
    // The promise never rejecting is a property of the whole routine, not of the per-tab loop. An
    // unhandled rejection inside an `onInstalled` listener is an extension error the user cannot
    // see and we cannot read.
    const boom = new Error('Tabs cannot be queried right now.')
    const h = harness({ tabs: [] })
    h.queryTabs.mockRejectedValueOnce(boom)

    const result = await h.run()

    expect(h.injections).toEqual([])
    // WHICH tab id accompanies it is not fixed by the interface (there is no tab yet), so only the
    // reporting itself is asserted — the failure must reach `onError` and not the caller.
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]!.err).toBe(boom)
    expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('counts every tab it saw when they all fail — the counts stay a true account of the run', async () => {
    const h = harness({
      tabs: [{ id: 1 }, { id: 2 }],
      inject: () => Promise.reject(new Error('nope')),
    })

    const result = await h.run()

    expect(result).toEqual({ tabsSeen: 2, tabsActivated: 0, tabsFailed: 2 })
    expect(h.errors.map((e) => e.tabId)).toEqual([1, 2])
    expectCountsAddUp(result)
  })

  it('reports zero of everything when no matching tab is open, which is the ordinary case', async () => {
    const h = harness({ tabs: [] })

    const result = await h.run()

    expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
    expect(h.injections).toEqual([])
    expect(h.errors).toEqual([])
    expectCountsAddUp(result)
  })
})
