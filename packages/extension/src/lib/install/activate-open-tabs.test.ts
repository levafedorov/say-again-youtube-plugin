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
 *   • a tab that has NOT finished loading is skipped, one whose status the runtime does not report is
 *     injected into anyway, and a skipped tab sits outside all three counts — the last group in this
 *     file, with the mechanism written out there. Injecting into a loading tab leaves that tab with no
 *     content script at all, which is this item's own defect caused by its own fix.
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

/**
 * As the browser answers a tab query. `status` is Chrome's own `'loading' | 'complete' | 'unloaded'`,
 * typed loosely on purpose: the point of the rule below is what happens when the runtime says
 * something we did not plan for, including nothing at all.
 */
interface QueriedTab {
  id?: number
  status?: string
}

function harness(options: {
  scripts?: DeclaredContentScript[]
  tabs?: QueriedTab[]
  inject?: (injection: Injection) => Promise<void>
}): Harness {
  const injections: Injection[] = []
  const order: string[] = []
  const errors: Array<{ err: unknown; tabId: number | undefined }> = []
  const queryTabs = vi.fn(async () => options.tabs ?? [])

  const run = () =>
    activateOpenTabs({
      getContentScripts: () => options.scripts ?? MANIFEST,
      queryTabs: queryTabs as unknown as (patterns: string[]) => Promise<QueriedTab[]>,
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

// ── a tab that has not finished loading is left to Chrome ────────────────────
//
// `queryTabs` answers with each tab's `status` as well as its id (an interface widening authorised at
// the batch level; the journal's interface block carries it). The rule is: inject into a tab that is
// finished, leave one that is not.
//
// WHY, IN THE USER'S TERMS, AND IT IS THE WORST FAILURE IN THIS ITEM. A tab that is still loading is
// already being served declaratively by Chrome — that is what "loading" means. Injecting on top of it
// puts two instances of the content script into one document in the SAME task, and WXT's
// single-instance handshake cannot survive that: `ContentScriptContext` recognises its own
// "script started" window message BY POSITION rather than by identity
// (`listenForNewerScripts({ ignoreFirstEvent: true })`). Instance 2 registers its listener before
// instance 1's message is delivered, swallows instance 1's message as "mine, ignore", then reads its
// OWN message as "a newer script started" and invalidates itself — after having already invalidated
// instance 1. Both die. The user switches to that tab and there is no strip, no deck tab and no
// interface of any kind, until a reload — which is the exact defect this item exists to remove, now
// caused by the fix for it. Nothing errors; the only symptom is absence.
//
// A discarded tab (`'unloaded'`) is skipped for the same reason from the other end: it has no renderer
// at all, and activating it makes Chrome load it fresh — declaratively — so an injection now would
// collide with that load exactly as above.
//
// AND THE THIRD RULE POINTS THE OTHER WAY, deliberately: `status` ABSENT means inject. It is the same
// fail-open reasoning as `world ?? 'ISOLATED'`. A runtime that stops reporting the field must not
// silently switch the whole routine off — that failure would be invisible, would look exactly like
// the original defect, and would be indistinguishable from "no tabs were open".
//
// SO THE FULL RULE IS: absent → inject; `'complete'` → inject; ANYTHING ELSE, recognised or not →
// skip. The two directions are not an inconsistency, they are the same trade read at two different
// scopes: an absent FIELD would cost every tab on that runtime, an unrecognised VALUE costs only the
// tabs actually in that state. The asymmetry between skipping wrongly and injecting wrongly is
// written out at the unrecognised-status case below, which is where it bites.
//
// A SKIPPED TAB IS OUTSIDE ALL THREE COUNTS. Not `tabsFailed`, because nothing failed; and not
// `tabsSeen`, because a tab counted as seen and as neither activated nor failed would break the
// invariant that is the only reason a genuinely dropped tab is visible at all.

describe('a tab that is still loading is left for Chrome to serve declaratively', () => {
  it('injects into a tab that reports itself complete — the ordinary case', async () => {
    const h = harness({ tabs: [{ id: 1, status: 'complete' }] })

    const result = await h.run()

    expect(h.order).toEqual(['1:MAIN', '1:ISOLATED'])
    expect(result).toEqual({ tabsSeen: 1, tabsActivated: 1, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('injects nothing into a tab that is still loading, and counts it nowhere', async () => {
    // Injected, this tab ends up with NO content script at all — both instances invalidate each
    // other — and the user sees a YouTube page with nothing of ours in it and no way to know why.
    const h = harness({ tabs: [{ id: 1, status: 'loading' }] })

    const result = await h.run()

    expect(
      h.injections,
      'a tab that Chrome is still serving declaratively was injected into — the two instances kill ' +
        'each other and the tab is left with no interface at all',
    ).toEqual([])
    expect(h.errors, 'skipping a loading tab is not a failure and must not be reported as one').toEqual([])
    expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('injects nothing into a discarded tab either — activating it starts a fresh declarative load', async () => {
    const h = harness({ tabs: [{ id: 1, status: 'unloaded' }] })

    const result = await h.run()

    expect(h.injections).toEqual([])
    expect(h.errors).toEqual([])
    expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('leaves a tab reporting a status nobody recognises alone, exactly like a loading one', async () => {
    // THE ONE PLACE IN THIS ROUTINE WHERE FAIL-OPEN IS THE WRONG INSTINCT, and the asymmetry is what
    // this case is really about. Chrome has ALREADY injected declaratively into every tab that began
    // loading after the install. So skipping a tab that was really finished merely forgoes a gain: it
    // stays inert until a reload, which is precisely where it was before this batch — the old floor.
    // Injecting into a tab that was really not finished DESTROYS something that was already right:
    // both instances annihilate by position and the tab is left with no interface at all, including
    // the working one Chrome had just put there. One mistake costs an improvement, the other costs the
    // user a UI they already had. And a future unknown value is most plausibly another inactive or
    // intermediate state (frozen, discarded, prerendering) — loading-like, not complete-like. Both
    // arguments land on skip.
    //
    // An ABSENT field keeps the opposite answer (the next case), and that is not an inconsistency:
    // absent means this runtime does not report the field at all, so skipping on it would switch the
    // whole routine off everywhere. An unrecognised value costs only the tabs actually in that state.
    const h = harness({ tabs: [{ id: 1, status: 'hypothetical-future-state' }] })

    const result = await h.run()

    expect(
      h.injections,
      'a tab reporting a status we do not recognise was injected into — an unknown state is far more ' +
        'likely to be inactive or intermediate than finished, and injecting into one takes away the ' +
        'interface Chrome had already put in that tab, which is worse than leaving it as it was',
    ).toEqual([])
    expect(h.errors, 'an unrecognised status is not an error, it is a reason not to touch the tab').toEqual([])
    expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('injects into a tab whose status the runtime does not report — fail open, never fail silent', async () => {
    // The dangerous inversion this pins: a filter written as "only if status is complete" turns the
    // whole routine into a no-op on any runtime that omits the field. Every already-open tab stays
    // dead, exactly as before the fix, and nothing anywhere says so.
    const h = harness({ tabs: [{ id: 1 }] })

    const result = await h.run()

    expect(
      h.order,
      'a tab with no reported status was skipped — an absent field must not switch the routine off',
    ).toEqual(['1:MAIN', '1:ISOLATED'])
    expect(result).toEqual({ tabsSeen: 1, tabsActivated: 1, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('takes the finished tabs out of a mixed answer and leaves the rest, keeping MAIN before ISOLATED', async () => {
    // The whole rule in one query answer. The ordering is re-asserted here on purpose: a skip
    // implemented in the wrong place could filter correctly and reorder the worlds while doing it,
    // and that failure is silent too (an empty strip for the life of the tab).
    const h = harness({
      tabs: [
        { id: 1, status: 'complete' },
        { id: 2, status: 'loading' },
        { id: 3, status: 'complete' },
        { id: 4, status: 'unloaded' },
        { id: 5 },
      ],
    })

    const result = await h.run()

    for (const tabId of [1, 3, 5]) {
      expect(
        h.order.filter((entry) => entry.startsWith(`${tabId}:`)),
        `tab ${tabId} should have been activated, sniffer first`,
      ).toEqual([`${tabId}:MAIN`, `${tabId}:ISOLATED`])
    }
    for (const tabId of [2, 4]) {
      expect(
        h.order.filter((entry) => entry.startsWith(`${tabId}:`)),
        `tab ${tabId} was not finished loading and should have been left alone`,
      ).toEqual([])
    }
    expect(h.injections).toHaveLength(6)
    expect(h.errors).toEqual([])
    expect(result).toEqual({ tabsSeen: 3, tabsActivated: 3, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('keeps the failure accounting straight when a skipped tab and a failing tab arrive together', async () => {
    // The two exclusions must not be confused with one another: one tab was never touched, the other
    // was touched and went wrong. Merging them would either hide a real failure or invent one.
    const boom = new Error('No tab with id: 3.')
    const h = harness({
      tabs: [
        { id: 1, status: 'complete' },
        { id: 2, status: 'loading' },
        { id: 3, status: 'complete' },
      ],
      inject: (injection) => (injection.tabId === 3 ? Promise.reject(boom) : Promise.resolve()),
    })

    const result = await h.run()

    expect(h.order.filter((entry) => entry.startsWith('2:'))).toEqual([])
    expect(h.errors).toEqual([{ err: boom, tabId: 3 }])
    expect(result).toEqual({ tabsSeen: 2, tabsActivated: 1, tabsFailed: 1 })
    expectCountsAddUp(result)
  })

  it('reports zero of everything when every open tab is still loading', async () => {
    // Indistinguishable from "no YouTube tab was open", and that is correct: in both cases there is
    // nothing for this routine to do, and Chrome will serve those tabs itself.
    const h = harness({
      tabs: [
        { id: 1, status: 'loading' },
        { id: 2, status: 'loading' },
      ],
    })

    const result = await h.run()

    expect(h.injections).toEqual([])
    expect(h.errors).toEqual([])
    expect(result).toEqual({ tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 })
    expectCountsAddUp(result)
  })

  it('still reports a tab with no id, which is a different thing from a tab that is not ready', async () => {
    // A tab answered without an id is a failure to activate something we meant to activate; a loading
    // tab is a decision not to. They must not collapse into each other.
    const h = harness({
      tabs: [{ status: 'complete' }, { id: 2, status: 'loading' }, { id: 3, status: 'complete' }],
    })

    const result = await h.run()

    expect(h.order.filter((entry) => entry.startsWith('3:'))).toEqual(['3:MAIN', '3:ISOLATED'])
    expect(h.errors).toHaveLength(1)
    expect(h.errors[0]!.tabId).toBeUndefined()
    expect(result).toEqual({ tabsSeen: 2, tabsActivated: 1, tabsFailed: 1 })
    expectCountsAddUp(result)
  })
})
