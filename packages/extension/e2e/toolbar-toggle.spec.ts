import fs from 'node:fs'
import path from 'node:path'
import { test, expect, EXTENSION_PATH } from './fixtures'
import type { BrowserContext, Page } from '@playwright/test'
import {
  makeCards,
  readActionState,
  readCards,
  readExtensionEnabled,
  readUiState,
  seedCards,
  seedExtensionEnabled,
  seedSettings,
  seedUiState,
  simulateYtNavigate,
} from './helpers'

// The browser-toolbar on/off switch (DD-31, AC-97…AC-100). One stored boolean —
// `local:extensionEnabled`, default `true` — is the whole feature. Everything else is a
// PROJECTION of it: the toolbar badge and tooltip, and what is present in every open
// YouTube tab, all delivered by `storage.onChanged`.
//
// **How the click is driven, and what that costs.** Playwright cannot click real browser
// chrome, and `chrome.action.onClicked.dispatch` is an internal test binding rather than
// the extension API — a spec built on it could go on passing after a physical click had
// stopped reaching the handler, which is worse than no coverage. So every test below
// flips the FLAG (through the service worker, via `seedExtensionEnabled`) and owns
// everything downstream of it. The one-line binding from the physical click to
// `toggleEnabled` is a declared manual gate, DW-84 — see the note at the end of this
// file's section in COVERAGE.md.
//
// The watch surface is the sized-player snapshot (it carries the control bar the Cards
// button is teleported into, and the caption line the strip replaces); the no-video
// surface is the home-feed snapshot.

const FIXTURE = 'youtube-watch-player-cards'

// AC-98: "within one second", measured on a tab that has finished loading.
// Every timed assertion below starts its clock the moment the storage write resolves.
const WITHIN_ONE_SECOND = 1000

// The indicator's exact strings come from the batch journal (the interface block for
// `lib/toolbar/action-state.ts` plus Lev's answer on the wording) — deliberately NOT
// from the source, so a change to the copy has to be a decision rather than a slip.
const BADGE_OFF = 'OFF'
const BADGE_ON = ''
const TITLE_ON = 'SayAgain is on — click to turn it off on YouTube'
const TITLE_OFF = 'SayAgain is off — click to turn it on'

// The one stylesheet the content script injects into the PAGE (not into the shadow
// root), and the page-level `<style>` the strip uses to hide YouTube's own caption line
// while ours is up. Both must be gone while SayAgain is off — the second one especially:
// leaving it behind gives the user NO subtitles at all, which is far worse than a stray
// selectable-text rule.
const SUBTITLE_STYLE_ID = 'say-again-subtitle-styles'
const HIDE_NATIVE_CAPTIONS_STYLE_ID = 'sayagain-hide-native-captions'

// The surfaces a user would point at. Asserted by what they ARE on screen, never by
// "some element of ours vanished".
const shadowHost = (page: Page) => page.locator('say-again-ui')
const strip = (page: Page) => page.locator('[data-sayagain-strip]')
const cardsButton = (page: Page) => page.getByRole('button', { name: 'Cards', exact: true })
const dashboardTab = (page: Page) => page.getByRole('button', { name: 'Open cards' })
const deckContent = (page: Page) => page.getByText('seeded phrase 1', { exact: true })

// A per-word ASR transcript for the current video, in the shape the main-world sniffer
// posts (same channel as strip.spec.ts). The videoId MUST match the `?v=` or the
// never-worse-than-native floor keeps the strip off. Distinct words, so `getByText`
// can never match the fixture's own native caption line ("Hello there general Kenobi").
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

async function waitForUi(page: Page) {
  await shadowHost(page).waitFor({ state: 'attached' })
}

async function postStripTranscript(page: Page, videoId = 'SMOKE_TEST') {
  await page.evaluate(
    ({ body, videoId }) => {
      window.postMessage(
        { source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body: JSON.stringify(body) },
        '*',
      )
    },
    { body: ASR_BODY, videoId },
  )
}

/** Mark the window so a page load (which would wipe it) is detectable afterwards. */
async function markDocument(page: Page) {
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__saSameDocument = true))
}
async function stillSameDocument(page: Page) {
  return page.evaluate(() => (window as unknown as Record<string, unknown>).__saSameDocument === true)
}

/** Everything of ours that lives in the PAGE's own DOM, by id or marker attribute. */
async function pageResidue(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        'say-again-ui, [id^="say-again"], [id^="sayagain"], [data-sayagain-strip], [data-sayagain-ctrl-host]',
      ),
    ).map((el) => el.id || el.tagName.toLowerCase()),
  )
}

/** Is YouTube's own caption line visible, i.e. not dimmed away by our hide-style? */
async function nativeCaptionOpacity(page: Page): Promise<string> {
  return page.evaluate(() => {
    const win = document.querySelector('.ytp-caption-window-container > *')
    return win ? getComputedStyle(win).opacity : 'absent'
  })
}

/** Flip the switch — the one thing a toolbar click is specified to do. */
async function switchOff(context: BrowserContext) {
  await seedExtensionEnabled(context, false)
}
async function switchOn(context: BrowserContext) {
  await seedExtensionEnabled(context, true)
}

test.describe('the toolbar on/off switch (DD-31)', () => {
  test('installing it and never touching the toolbar: YouTube looks exactly as it does today (AC-97)', async ({
    openWatch,
    openHome,
    context,
  }) => {
    // Nothing seeds the flag here, on purpose. This is the ONLY test in the file that
    // exercises the default: a spec that always writes `true` first would prove the
    // seeder works and would keep passing if the default flipped to `false` on install.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, makeCards(3))
    await seedUiState(context)

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(cardsButton(watch)).toBeVisible()
    await postStripTranscript(watch)
    await expect(watch.getByText(STRIP_LINE)).toBeVisible()
    expect(await watch.evaluate((id) => !!document.getElementById(id), SUBTITLE_STYLE_ID)).toBe(true)

    const home = await openHome()
    await waitForUi(home)
    await expect(dashboardTab(home)).toBeVisible()

    // …and it really was the DEFAULT that decided it: nothing was ever written.
    expect(await readExtensionEnabled(context)).toBeUndefined()
  })

  test('switching it off empties every open YouTube tab at once — a video and the home feed — with no reload (AC-98)', async ({
    openWatch,
    openHome,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, makeCards(3))
    await seedUiState(context)

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await postStripTranscript(watch)
    // Everything the watch page actually has, present before the flip — so the
    // assertions below are about it going away, not about it never being there.
    await expect(watch.getByText(STRIP_LINE)).toBeVisible()
    await expect(strip(watch)).toHaveCount(1)
    await expect(cardsButton(watch)).toBeVisible()

    const home = await openHome()
    await waitForUi(home)
    await expect(dashboardTab(home)).toBeVisible()

    await markDocument(watch)
    await markDocument(home)
    // A playback position the flip must not disturb (AC-98: the video keeps playing
    // and does not jump). The fixture's <video> holds an assigned currentTime with no
    // media attached — the same fact replay.spec.ts leans on.
    await watch.evaluate(() => ((document.querySelector('video') as HTMLVideoElement).currentTime = 12))

    await switchOff(context)

    // The watch page: the shadow host, our strip and the control-bar Cards button.
    await expect(shadowHost(watch)).toHaveCount(0, { timeout: WITHIN_ONE_SECOND })
    await expect(strip(watch)).toHaveCount(0)
    await expect(watch.getByText(STRIP_LINE)).toHaveCount(0)
    await expect(cardsButton(watch)).toHaveCount(0)

    // The home feed, which was never touched and never focused — the second tab is the
    // whole point of AC-98, and one that only cleans the active tab passes without it.
    await expect(shadowHost(home)).toHaveCount(0, { timeout: WITHIN_ONE_SECOND })
    await expect(dashboardTab(home)).toHaveCount(0)

    // Neither page reloaded, and the video did not move.
    expect(await stillSameDocument(watch)).toBe(true)
    expect(await stillSameDocument(home)).toBe(true)
    expect(await watch.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)).toBe(12)
  })

  test('switched off, the page is YouTube’s own again: our stylesheet is gone and YouTube’s captions are back (AC-98)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })

    const page = await openWatch(FIXTURE)
    await waitForUi(page)
    await postStripTranscript(page)
    await expect(page.getByText(STRIP_LINE)).toBeVisible()

    // While the strip is up, both page-level styles are in place: ours makes the caption
    // text selectable, and YouTube's own caption line is dimmed out from under it.
    expect(await page.evaluate((id) => !!document.getElementById(id), SUBTITLE_STYLE_ID)).toBe(true)
    expect(await page.evaluate((id) => !!document.getElementById(id), HIDE_NATIVE_CAPTIONS_STYLE_ID)).toBe(true)
    expect(await nativeCaptionOpacity(page)).toBe('0')

    await switchOff(context)
    await expect(shadowHost(page)).toHaveCount(0, { timeout: WITHIN_ONE_SECOND })

    // The stylesheet the content script injects into the page (it outlives the app, so
    // the app's own teardown cannot be what removes it).
    await expect
      .poll(() => page.evaluate((id) => document.getElementById(id), SUBTITLE_STYLE_ID))
      .toBeNull()
    // And the one with teeth: a surviving native-caption hide leaves the user with NO
    // subtitles at all while SayAgain is off — worse than any stray rule of ours.
    expect(await page.evaluate((id) => document.getElementById(id), HIDE_NATIVE_CAPTIONS_STYLE_ID)).toBeNull()
    expect(await nativeCaptionOpacity(page)).toBe('1')
    await expect(page.getByText('Hello there general Kenobi')).toBeVisible()

    // Nothing of ours is left anywhere in the page's own DOM.
    expect(await pageResidue(page)).toEqual([])
  })

  test('a YouTube page opened while it is off shows nothing at all — and never flashes it first (AC-98)', async ({
    context,
  }) => {
    // The slowest test in this file by construction: it has to wait past DD-20's 5 s
    // hard-timeout backstop before "nothing appeared" means anything, so six of the
    // default thirty seconds are gone before the first assertion. What is left is shared
    // with the browser-context teardown, which this harness is already slow enough at to
    // time out tests of its own — intermittently, in deck-replay, player-banner and
    // review-player, on the batch base just as much as here. The wait is load-bearing and
    // must not be shortened, so the ceiling is raised instead. Assertion timeouts are
    // untouched, so a real hang still fails this test.
    test.setTimeout(60_000)

    await seedExtensionEnabled(context, false)
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true })

    // The page is opened by hand rather than through `openWatch`, so a recorder can be
    // installed BEFORE the document exists. A check made only after a long wait cannot
    // tell "never appeared" from "appeared and was taken away" — and the second is a real
    // failure a user would see as a flicker. So the recorder watches INSERTIONS (the
    // mutation records themselves, not the DOM at callback time, which would already be
    // clean again after an add-and-remove inside one task).
    const page = await context.newPage()
    await page.addInitScript(() => {
      const seen: string[] = []
      ;(window as unknown as Record<string, unknown>).__saSightings = seen
      const name = (el: Element): string | null => {
        if (el.tagName.toLowerCase() === 'say-again-ui') return 'say-again-ui'
        if (el.id === 'say-again-subtitle-styles') return 'subtitle stylesheet'
        if (el.id === 'sayagain-hide-native-captions') return 'native-caption hide'
        if (el.hasAttribute('data-sayagain-strip')) return 'strip'
        if (el.hasAttribute('data-sayagain-ctrl-host')) return 'control-bar host'
        return null
      }
      const record = (el: Element) => {
        for (const found of [name(el), ...Array.from(el.querySelectorAll('*')).map(name)]) {
          if (found && !seen.includes(found)) seen.push(found)
        }
      }
      // Anything already inserted before this script ran (a document_start content
      // script could beat it), then every insertion from here on.
      if (document.documentElement) record(document.documentElement)
      new MutationObserver((records) => {
        for (const r of records) {
          for (const node of Array.from(r.addedNodes)) {
            if (node instanceof Element) record(node)
          }
        }
      }).observe(document, { childList: true, subtree: true })
    })

    await page.goto(`https://www.youtube.com/watch?v=SMOKE_TEST&fixture=${FIXTURE}`)
    await postStripTranscript(page)
    // Well past the settle signal AND past the 5 s hard-timeout backstop (DD-20), so
    // "it simply had not mounted yet" is not an explanation for the emptiness.
    await page.waitForTimeout(6000)

    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__saSightings)).toEqual([])
    await expect(shadowHost(page)).toHaveCount(0)
    await expect(cardsButton(page)).toHaveCount(0)
    await expect(deckContent(page)).toHaveCount(0)
    expect(await pageResidue(page)).toEqual([])
    // Plain YouTube: its own caption line is the one on screen.
    await expect(page.getByText('Hello there general Kenobi')).toBeVisible()

    // The recorder proves itself, in the same page, rather than being taken on trust: an
    // empty list is only evidence if a NON-empty one is reachable. Switching on must fill
    // it — if it does not, the emptiness above meant "the detector is blind", not "nothing
    // ever appeared", and this test would otherwise pass with the feature entirely broken.
    await switchOn(context)
    await waitForUi(page)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__saSightings))
      .toEqual(expect.arrayContaining(['say-again-ui', 'subtitle stylesheet']))
  })

  test('turned back on after browsing while off, it lands on the page the user is on NOW (AC-98)', async ({
    openWatch,
    context,
  }) => {
    // The trap this catches is remembered state: an implementation that puts back the
    // surface the tab HAD when it was switched off passes every other test in this file.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, makeCards(3))
    await seedUiState(context)

    const page = await openWatch(FIXTURE, 'VIDEO_A')
    await waitForUi(page)
    await expect(cardsButton(page)).toBeVisible()
    await markDocument(page)

    await switchOff(context)
    await expect(shadowHost(page)).toHaveCount(0, { timeout: WITHIN_ONE_SECOND })

    // Two in-page navigations while off: another video, then off the video pages
    // entirely. Neither may mount anything, and neither may be remembered.
    await simulateYtNavigate(page, `https://www.youtube.com/watch?v=VIDEO_B&fixture=${FIXTURE}`)
    await expect(shadowHost(page)).toHaveCount(0)
    await simulateYtNavigate(page, 'https://www.youtube.com/')
    await expect(shadowHost(page)).toHaveCount(0)

    await switchOn(context)

    // The home feed is where the tab is, so the home feed's surface is what appears:
    // the right-edge deck tab, and NOT the watch page's control-bar Cards button.
    await expect(dashboardTab(page)).toBeVisible({ timeout: WITHIN_ONE_SECOND })
    await expect(shadowHost(page)).toHaveCount(1)
    await expect(cardsButton(page)).toHaveCount(0)
    expect(await stillSameDocument(page)).toBe(true)
  })

  test('switching it off destroys nothing: the cards and the open deck come back untouched (AC-100)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const seeded = makeCards(3)
    // The three ids taken FROM the seed rather than written out, so the assertion keeps
    // saying "these cards, untouched" whatever id `makeCard` mints.
    const seededIds = seeded.map((c) => c.id)
    await seedCards(context, seeded)
    await seedUiState(context, { deck_open: true }) // the user left the deck open

    const page = await openWatch(FIXTURE)
    await waitForUi(page)
    await expect(deckContent(page)).toBeVisible()
    await markDocument(page)

    await switchOff(context)
    await expect(shadowHost(page)).toHaveCount(0, { timeout: WITHIN_ONE_SECOND })
    // Off is a decision about what is SHOWN, never about what is kept.
    expect((await readCards(context)).map((c) => c.id)).toEqual(seededIds)
    expect(await readUiState(context)).toMatchObject({ deck_open: true })

    await switchOn(context)
    await waitForUi(page)

    // Back exactly as it was — the deck is open again with no click anywhere.
    await expect(deckContent(page)).toBeVisible()
    await expect(page.getByText('seeded phrase 3', { exact: true })).toBeVisible()
    expect((await readCards(context)).map((c) => c.id)).toEqual(seededIds)
    expect(await stillSameDocument(page)).toBe(true)
  })

  test('the toolbar icon says which state it is in: an OFF badge and a matching tooltip, both ways (AC-99)', async ({
    context,
  }) => {
    // Read back through the real extension APIs from the service worker. The pixels are
    // not machine-checkable, but the state behind them is. `{}` (no tabId) is deliberate:
    // one switch for the whole profile means the GLOBAL indicator has to move.
    await expect.poll(() => readActionState(context)).toEqual({ badge: BADGE_ON, title: TITLE_ON })

    await switchOff(context)
    await expect.poll(() => readActionState(context)).toEqual({ badge: BADGE_OFF, title: TITLE_OFF })

    await switchOn(context)
    await expect.poll(() => readActionState(context)).toEqual({ badge: BADGE_ON, title: TITLE_ON })
  })

  test('the built extension declares a clickable toolbar action — an action key, and no popup on it', async () => {
    // Chrome fires `action.onClicked` only when an `action` key is declared AND it has no
    // `default_popup` ("This event will not fire if the action has a popup"). A popup
    // creeping back in would swallow every click silently, with nothing else failing —
    // so this cheap read of the built manifest is the guard for the whole feature.
    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf8'))
    expect(manifest.action, 'the manifest declares no `action` key, so the icon cannot be clicked').toBeDefined()
    expect(manifest.action).not.toHaveProperty('default_popup')
  })
})
