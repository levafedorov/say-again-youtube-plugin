import { test, expect } from './fixtures'
import type { BrowserContext, Page } from '@playwright/test'
import {
  BACKEND_ORIGIN,
  dragSelectCaption,
  makeCards,
  readCards,
  seedCards,
  seedSettings,
  seedUiState,
  serviceWorker,
} from './helpers'

// DD-34 / AC-111 — the tab that was ALREADY OPEN when the extension was installed or updated.
//
// WHAT THIS FILE DOES **NOT** COVER, said first so nobody mistakes its scope. It does not test
// `runtime.onInstalled`. That event cannot be dispatched from a test, and Playwright can
// neither install nor update an extension (`DW-90`) — so "the event fires, and it carries
// `install` / `update`" is a declared MANUAL check (the `chrome://extensions` Reload button
// reports `update`, which makes it a ten-second one). What is proved here is the CONSEQUENCE of
// the injection the event triggers, driven by hand from the service worker.
//
// The consequence is worth a spec of its own because the guarantee behind it is not ours. On an
// update Chrome invalidates the old content script's extension context, but **the DOM it built
// keeps standing** — shadow host, page-level <style> elements and all. What removes it is WXT's
// content-script invalidation handshake: the new `ContentScriptContext` posts a window message,
// the older instance matches it by entrypoint name and invalidates itself, and
// `createShadowRootUi`'s own `onInvalidated(remove)` runs the Vue teardown (`app.unmount()`)
// BEFORE taking the host out of the document. The teardown running first is load-bearing:
// `RollingSubtitles`' `onBeforeUnmount` is what removes the page-level styles that hide
// YouTube's native caption line. A DOM sweep would remove the host without it and leave the
// viewer with YouTube's captions hidden and nothing of ours drawing them — worse than the bug
// this batch came to fix, and silent. DD-34 chose the handshake for exactly that reason and
// accepted a dependence on a WXT internal that no WXT type promises, on the condition that it
// be answered by a test rather than by a comment. This is that test.
//
// The seam's own logic (the ordering, the match-pattern union, a tab with no id, per-tab
// failures, the counts) is unit-tested beside `lib/install/activate-open-tabs.ts`, and the
// built-manifest assertions live with the build-target acceptance checks. Neither is repeated
// here. The derivation below is re-done in the spec deliberately: this file is about what the
// REAL `chrome.scripting.executeScript` does to a real page, so it must not borrow the
// product's arithmetic to decide what to inject — but it must not hardcode a path list either
// (a WXT output rename would then be injected-into-nothing and this spec would keep passing),
// so the file list, the worlds and the match patterns come from the extension's OWN manifest.
const FIXTURE = 'youtube-watch-player-cards'
const CAPTION = 'Hello there general Kenobi'

// The strip needs a transcript tagged with the CURRENT ?v= or the never-worse-than-native floor
// keeps it off (same rule as strip.spec.ts). Words the fixture's native caption line does not
// contain, so a match is always OUR strip.
const STRIP_LINE = 'alpha bravo charlie delta'
const ASR_BODY = {
  events: [
    {
      tStartMs: 0,
      segs: [
        { utf8: 'alpha', tOffsetMs: 0 },
        { utf8: 'bravo', tOffsetMs: 300 },
        { utf8: 'charlie', tOffsetMs: 600 },
        { utf8: 'delta', tOffsetMs: 900 },
      ],
    },
  ],
}

// The page-level elements SayAgain puts in the HOST page — everything that a host removed
// without its Vue teardown would leave behind. Ids read out of the source, never guessed:
//   `say-again-subtitle-styles`      → entrypoints/content/index.ts (the selectable-caption
//                                      sheet; owned by the on/off gate, outlives the app)
//   `sayagain-hide-native-captions`  → lib/adapters/youtube-player-adapter.ts, driven by
//                                      RollingSubtitles while the strip draws
//   `sayagain-hide-skip-ahead`       → same adapter, same lifetime
const SUBTITLE_SHEET = '#say-again-subtitle-styles'
const HIDE_NATIVE_CAPTIONS = '#sayagain-hide-native-captions'
const HIDE_SKIP_AHEAD = '#sayagain-hide-skip-ahead'

// The MAIN-world sniffer's idempotence marker, and its VALUE — the window-message protocol the
// sniffer in this document speaks. A second copy of the sniffer sees it and returns before
// patching anything; a copy speaking a different protocol deliberately replaces instead.
const SNIFFER_MARKER = '__sayAgainSnifferProtocol'
const SNIFFER_PROTOCOL = 'sayagain-sniffer/1'

// How long to let the page settle before reading a state that a LATER event could still break.
// Used only where "it is right now" is not the claim — see the style assertions.
const SETTLE_MS = 700

interface InjectionReport {
  /** The match patterns the tab query was given — the union of the manifest's own. */
  patterns: string[]
  /** One entry per world, in the order they were injected. */
  order: Array<{ world: string; files: string[] }>
  tabsSeen: number
  tabsInjected: number
}

/**
 * Do to the open tabs what the worker does on install/update — from the worker, with the real
 * `chrome.scripting.executeScript`, and with the file list read from the extension's own
 * manifest. The one thing this cannot reproduce is the trigger (`runtime.onInstalled`); see the
 * note at the top of the file.
 */
async function activateOpenTabsFromWorker(context: BrowserContext): Promise<InjectionReport> {
  const sw = await serviceWorker(context)
  return sw.evaluate(async () => {
    interface Declared {
      js?: string[]
      matches?: string[]
      world?: 'MAIN' | 'ISOLATED'
    }
    const manifest = chrome.runtime.getManifest() as unknown as { content_scripts?: Declared[] }
    const declared = manifest.content_scripts ?? []
    // MAIN strictly before ISOLATED: the app POSTS its auto-caption request once, at mount, and a
    // `postMessage` nobody is listening for is gone rather than queued — so if the sniffer is not
    // in the page at that instant the request is lost for good and nothing re-issues it. On an
    // already-loaded page the body that request produces is the only one the tab will ever
    // produce (DD-34). The caption machinery itself is all in the sniffer, not here.
    const order = (['MAIN', 'ISOLATED'] as const)
      .map((world) => ({
        world,
        files: declared
          .filter((script) => (script.world ?? 'ISOLATED') === world)
          .flatMap((script) => script.js ?? []),
      }))
      .filter((batch) => batch.files.length > 0)
    const patterns = [...new Set(declared.flatMap((script) => script.matches ?? []))]
    const tabs = await chrome.tabs.query({ url: patterns })
    let tabsInjected = 0
    for (const tab of tabs) {
      if (tab.id === undefined) continue
      // THIS COPY IS OBLIGED TO MIRROR THE PRODUCT'S LOADING FILTER, and that obligation is the
      // price of re-implementing the injection rather than importing it — a price worth paying for
      // the independence (see the note at the top), but only if the mirror is kept. Skip anything
      // not `complete`; an ABSENT `status` means inject, which is the product's fail-open rule.
      // Without this line the helper is a trap rather than a witness: injecting into a page that
      // is still loading lands a second content script beside Chrome's declarative one, and when
      // both start in the same task WXT's handshake invalidates BOTH — so the spec would destroy
      // the very `say-again-ui` it goes on to assert, and fail for a reason that has nothing to do
      // with the product. Every test here happens to wait for the app before injecting, so today
      // the tab is always `complete`; that is exactly the kind of harmless that stops being
      // harmless the first time somebody adds a case that does not wait.
      if (tab.status !== undefined && tab.status !== 'complete') continue
      for (const batch of order) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: batch.files,
          world: batch.world,
        })
      }
      tabsInjected++
    }
    return {
      patterns,
      order: order.map((batch) => ({ world: batch.world as string, files: batch.files })),
      tabsSeen: tabs.length,
      tabsInjected,
    }
  })
}

async function waitForApp(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

/** Feed a transcript the way the sniffer does — WITH the videoId, so the strip actually draws. */
async function postStripTranscript(page: Page, body: unknown, videoId = 'SMOKE_TEST') {
  await page.evaluate(
    ({ body, videoId }) => {
      window.postMessage(
        { source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body: JSON.stringify(body) },
        '*',
      )
    },
    { body, videoId },
  )
}

/**
 * Mark the host that is on screen NOW, so the one that arrives after the injection is
 * distinguishable from it. Without this, "exactly one host" can be satisfied by the moment
 * between the old one leaving and the new one arriving — a spec that asserted the count then
 * would stay green through a page left with two interfaces.
 */
async function markCurrentHost(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll('say-again-ui').forEach((host) => host.setAttribute('data-e2e-pre-injection', ''))
  })
}

const countOf = (page: Page, selector: string) => page.evaluate((s) => document.querySelectorAll(s).length, selector)

test.describe('a YouTube tab that was already open when the extension arrived (DD-34, AC-111)', () => {
  test.beforeEach(async ({ context }) => {
    // A native language is set, so a capture opens the popup rather than the first-run language
    // window; a returning user's UI state, so no onboarding overlay sits on top of the surfaces
    // this spec is looking at.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedUiState(context)
  })

  test('an update lands in the open tab: one SayAgain interface, YouTube’s own captions handed back, and a phrase can still be saved', async ({
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    // The tab the user is actually watching: our strip is drawing, which means SayAgain has
    // reached into the HOST page and hidden YouTube's own caption line. This is the state that
    // makes the assertions below mean something — there is now something to orphan.
    await postStripTranscript(page, ASR_BODY)
    await expect(page.getByText(STRIP_LINE)).toBeVisible()
    await expect.poll(() => countOf(page, HIDE_NATIVE_CAPTIONS)).toBe(1)
    expect(await countOf(page, SUBTITLE_SHEET)).toBe(1)
    await markCurrentHost(page)

    // The update arrives: the worker injects every declared content script into the tab.
    const report = await activateOpenTabsFromWorker(context)
    // The spec's own premise, not a manifest acceptance check (those live with the
    // build-target tests): the injection really did run against this tab, MAIN world first,
    // with files that came from the manifest rather than from this file.
    expect(report.patterns).toContain('*://*.youtube.com/*')
    expect(report.order.map((batch) => batch.world)).toEqual(['MAIN', 'ISOLATED'])
    expect(report.order[0].files.length).toBeGreaterThan(0)
    expect(report.order[1].files.length).toBeGreaterThan(0)
    expect(report.tabsInjected).toBe(1)

    // The new interface is here — waited for by its own evidence (a host that is NOT the one
    // marked before the injection), never by a bare count that "not built yet" would satisfy.
    await page.locator('say-again-ui:not([data-e2e-pre-injection])').waitFor({ state: 'attached' })
    // …and it is the ONLY one. Two hosts is the failure the whole WXT-handshake dependency
    // exists to prevent: the previous version's UI standing beside the new one, both listening,
    // both drawing.
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    await expect(page.locator('say-again-ui[data-e2e-pre-injection]')).toHaveCount(0)

    // Nothing the previous version put into the HOST page is left behind. The new mount has no
    // transcript (the sniffer's buffer is empty in a snapshot page), so its strip is not
    // drawing — which means YouTube's caption line must be visible again and the two hide
    // sheets must be gone. A host removed WITHOUT its Vue teardown — a DOM sweep — leaves them
    // exactly here, and the viewer is left with no captions at all from anybody.
    // Read after a settle because the risk is a LATE removal/insertion, not an early one: the
    // old instance's cleanup runs after the new instance has already started.
    await page.waitForTimeout(SETTLE_MS)
    expect(await countOf(page, HIDE_NATIVE_CAPTIONS)).toBe(0)
    expect(await countOf(page, HIDE_SKIP_AHEAD)).toBe(0)
    await expect(page.locator('.ytp-caption-segment')).toBeVisible()
    // The one sheet that OUTLIVES the app (the on/off gate owns it): exactly one, not two and
    // not zero. Zero is a real hazard rather than a hypothetical — the retiring instance
    // removes this element by id on invalidation while the arriving one injects it by id, so
    // the wrong order would leave the strip's text unselectable with nothing to say so.
    expect(await countOf(page, SUBTITLE_SHEET)).toBe(1)

    // And the surviving interface is ALIVE, not a corpse. One UI that no longer works would
    // satisfy every count above, and that is precisely what a sweep would have produced.
    // "Alive" is asserted as the user meets it (AC-111: a phrase can be captured — the same as
    // on a freshly opened video) and it is a genuine liveness probe rather than a repaint: the
    // deck badge is read from `chrome.storage.local`, and the Save writes back to it, both of
    // which need a LIVE extension context — an invalidated one throws.
    await expect(page.getByRole('button', { name: 'Cards' })).toContainText('2')
    await dragSelectCaption(page)
    await page.getByRole('dialog', { name: 'Saved phrase' }).waitFor()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await readCards(context)).length, { timeout: 5000 }).toBe(3)
    expect((await readCards(context)).map((card) => card.phrase_text)).toContain(CAPTION)
  })

  test('the activated tab holds ONE sniffer, not two: a caption response still arrives once, and the strip draws it', async ({
    openWatch,
    context,
  }) => {
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    // The sniffer answers a caption response by posting `timedtext-body` into the page. Count
    // those, because that count IS the number of sniffers: the MAIN world is page JavaScript
    // and an extension update kills none of it, so a second copy would not replace the first —
    // it would wrap its own `fetch` wrapper. Two sniffers means two `request-auto-captions`
    // handlers with separate in-flight guards, i.e. two overlapping off→on caption toggles on
    // one video: a visible flicker of YouTube's own CC button and a strip that fills in only
    // when the retry loop wins.
    await page.evaluate(() => {
      const seen: string[] = []
      ;(window as unknown as { __e2eTimedtextBodies: string[] }).__e2eTimedtextBodies = seen
      window.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { source?: string; type?: string; body?: string }
        if (data?.source === 'sayagain-sniffer' && data.type === 'timedtext-body') seen.push(data.body ?? '')
      })
    })
    // The only caption response in this page is the one this spec makes: the snapshot never
    // requests /api/timedtext, so it is routed here rather than in fixtures.ts (nothing else
    // needs it) and it never leaves the machine.
    await page.route('https://www.youtube.com/api/timedtext**', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(ASR_BODY) }),
    )

    // The declarative copy is already in the page (Chrome injected it at document_start), so
    // this injection is the SECOND — exactly the case an update produces.
    await activateOpenTabsFromWorker(context)
    // The marker's value, which is the guard itself: the protocol the sniffer in this document
    // speaks. A copy finding its own protocol here defers; one finding a different protocol
    // replaces (so a protocol change is never answered in a language the new app cannot read).
    expect(
      await page.evaluate((key) => (window as unknown as Record<string, unknown>)[key], SNIFFER_MARKER),
    ).toBe(SNIFFER_PROTOCOL)

    // One response through the patched fetch…
    await page.evaluate(() => void fetch('/api/timedtext?v=SMOKE_TEST&fmt=json3'))
    const bodies = () =>
      page.evaluate(() => (window as unknown as { __e2eTimedtextBodies: string[] }).__e2eTimedtextBodies.length)
    await expect.poll(bodies).toBeGreaterThan(0)
    // …and, after everything has had time to arrive, still exactly one message. Nested wrappers
    // post synchronously off the same response, so a second one would already be here.
    await page.waitForTimeout(SETTLE_MS)
    expect(await bodies()).toBe(1)

    // The consequence the user sees: the surviving sniffer is a working one, so the transcript
    // reaches the freshly-injected app and the strip draws — the activated tab is not merely
    // free of duplicates, it captures.
    await expect(page.getByText(STRIP_LINE)).toBeVisible()
  })

  test('a tab that is not YouTube is left alone — the worker never injects into it', async ({
    openWatch,
    context,
  }) => {
    const youtube = await openWatch(FIXTURE)
    await waitForApp(youtube)
    // Some other page the user happens to have open. Any origin that is not youtube.com would
    // do; the fake backend serves a real one, so nothing here reaches the internet. Its health
    // route on purpose rather than its goodbye page — that one RECORDS every request it gets,
    // and this spec has no business leaving a mark in a list another spec asserts on.
    const other = await context.newPage()
    await other.goto(`${BACKEND_ORIGIN}/__test/health`)

    const report = await activateOpenTabsFromWorker(context)

    // Chrome's own match-pattern filtering, which no unit test can stand in for: the seam's
    // union of `matches` is asserted beside the module, but whether the browser then hands back
    // ONLY the matching tabs is the browser's answer, and this is where it is read.
    expect(report.tabsSeen).toBe(1)
    expect(report.tabsInjected).toBe(1)
    expect(await countOf(other, 'say-again-ui')).toBe(0)
    // Nor did anything of ours end up in that page's head.
    expect(await countOf(other, SUBTITLE_SHEET)).toBe(0)
    await other.close()
  })
})
