import { test, expect } from './fixtures'
import type { BrowserContext, Page } from '@playwright/test'
import {
  seedCards,
  makeCard,
  makeCards,
  seedUiState,
  seedLegacyUiStateV5,
  readUiState,
  readUiStateVersion,
  simulateYtNavigate,
  storageGetAll,
} from './helpers'

// DD-30 — the cards deck's open state is ONE state, shared by the
// watch page and the dashboard. Opened on either surface means opened on the other.
//
// This has to be e2e and it has to open TWO pages: the two surfaces are two separately
// mounted apps (DD-19), and the only place both exist at once is here. A unit test can
// prove the store has one member; only this can prove a user who opens the deck on the
// home feed and clicks into a video finds it already open.
//
// The watch surface is the sized-player snapshot (it carries the control bar the Cards
// button is teleported into); the dashboard surface is the home-feed snapshot.

const FIXTURE = 'youtube-watch-player-cards'

/** The watch surface's entry point: the Cards button in the player control bar. */
const cardsButton = (page: Page) => page.getByRole('button', { name: 'Cards', exact: true })
/** The dashboard surface's entry point: the right-edge tab. */
const dashboardTab = (page: Page) => page.getByRole('button', { name: 'Open cards' })
/** Deck content: a seeded card is on screen only while the deck is open. */
const deckContent = (page: Page) => page.getByText('seeded phrase 1', { exact: true })

async function waitForUi(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

// Wait for the click to have reached storage before opening the OTHER surface. The
// second surface reads the record when it mounts, so without this gate the test races
// the write and would flake rather than fail honestly. It is a synchronisation point,
// not the assertion — every test below still decides on what is on screen.
async function deckStateSettled(context: BrowserContext, open: boolean) {
  await expect
    .poll(async () => (await readUiState(context))?.deck_open, { timeout: 5000 })
    .toBe(open)
}

test.describe('one shared deck state — opening crosses surfaces (DD-30)', () => {
  test('open the deck on the home feed, then click into a video → it is already open there', async ({
    openHome,
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context) // returning user, deck closed

    const home = await openHome()
    await waitForUi(home)
    await dashboardTab(home).click()
    await expect(deckContent(home)).toBeVisible()
    await deckStateSettled(context, true)

    // A video page, opened fresh. No second click anywhere.
    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(deckContent(watch)).toBeVisible()
  })

  test('open the deck on a video, then go to the home feed → it is already open there', async ({
    openHome,
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context)

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await cardsButton(watch).click()
    await expect(deckContent(watch)).toBeVisible()
    await deckStateSettled(context, true)

    const home = await openHome()
    await waitForUi(home)
    await expect(deckContent(home)).toBeVisible()
  })
})

test.describe('one shared deck state — closing crosses surfaces too (DD-30)', () => {
  // The mirror half, and the half that catches the implementation which can only ever
  // travel one way: a deck that opens across surfaces but never closes across them
  // would satisfy DD-30 completely and still be broken.

  test('close it on a video, then open the home feed → it is closed there', async ({
    openHome,
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true }) // arrives open

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(deckContent(watch)).toBeVisible()

    await watch.getByRole('button', { name: 'Close' }).click()
    await expect(deckContent(watch)).toHaveCount(0)
    await deckStateSettled(context, false)

    const home = await openHome()
    await waitForUi(home)
    // The tab is there to reopen with — but nothing opened by itself.
    await expect(dashboardTab(home)).toBeVisible()
    await expect(deckContent(home)).toHaveCount(0)
  })

  test('close it on the home feed, then open a video → it is closed there', async ({
    openHome,
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true })

    const home = await openHome()
    await waitForUi(home)
    await expect(deckContent(home)).toBeVisible()

    await home.getByRole('button', { name: 'Close' }).click()
    await expect(deckContent(home)).toHaveCount(0)
    await deckStateSettled(context, false)

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(cardsButton(watch)).toBeVisible()
    await expect(deckContent(watch)).toHaveCount(0)
  })

  test('the control-bar button still toggles shut on its own surface, and that shuts it everywhere', async ({
    openHome,
    openWatch,
    context,
  }) => {
    // Not the X but the entry point itself used as a toggle — the other way a user
    // closes the deck on a watch page.
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true })

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(deckContent(watch)).toBeVisible()

    await cardsButton(watch).click()
    await expect(deckContent(watch)).toHaveCount(0)
    await deckStateSettled(context, false)

    const home = await openHome()
    await waitForUi(home)
    await expect(deckContent(home)).toHaveCount(0)
  })
})

test.describe('the shared state survives a reload and an in-page navigation (DD-30)', () => {
  test('open on the home feed survives a reload of the home feed', async ({ openHome, context }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context)
    const page = await openHome()
    await waitForUi(page)

    await dashboardTab(page).click()
    await expect(deckContent(page)).toBeVisible()
    await deckStateSettled(context, true)

    await page.reload()
    await waitForUi(page)
    await expect(deckContent(page)).toBeVisible()
  })

  test('CLOSED also survives a reload — nothing opens by itself', async ({ openWatch, context }) => {
    // The negative half. Persistence that only ever restores "open" is indistinguishable
    // from a deck that is always open.
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: false })

    const page = await openWatch(FIXTURE)
    await waitForUi(page)
    await expect(deckContent(page)).toHaveCount(0)

    await page.reload()
    await waitForUi(page)
    await expect(cardsButton(page)).toBeVisible()
    await expect(deckContent(page)).toHaveCount(0)
  })

  test('an in-page jump to another video re-mounts the app with the deck still open', async ({
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context)

    const page = await openWatch(FIXTURE, 'VIDEO_A')
    await waitForUi(page)
    await cardsButton(page).click()
    await expect(deckContent(page)).toBeVisible()
    await deckStateSettled(context, true)

    // A different `?v=` does the load-bearing full rebuild (DD-19), so the deck the user
    // is looking at is genuinely torn down and re-created. Wait for the NEW host before
    // asserting, or the assertion could still be reading the old one.
    const before = await page.locator('say-again-ui').elementHandle()
    await simulateYtNavigate(page, `https://www.youtube.com/watch?v=VIDEO_B&fixture=${FIXTURE}`)
    await expect
      .poll(() => page.evaluate((el) => el !== document.querySelector('say-again-ui'), before), {
        timeout: 8000,
      })
      .toBe(true)

    await expect(deckContent(page)).toBeVisible()
  })

  test('an in-page jump from a video to the home feed keeps the deck open across the surface swap', async ({
    openWatch,
    context,
  }) => {
    // The crossing without a page load at all: the watch app is torn down, the dashboard
    // app takes its place (DD-19), and the deck must not blink shut in between.
    await seedCards(context, makeCards(3))
    await seedUiState(context)

    const page = await openWatch(FIXTURE, 'VIDEO_A')
    await waitForUi(page)
    await cardsButton(page).click()
    await expect(deckContent(page)).toBeVisible()
    await deckStateSettled(context, true)

    await simulateYtNavigate(page, 'https://www.youtube.com/')

    // The surface really did swap: the watch entry point is gone, the dashboard tab is here.
    await expect(dashboardTab(page)).toBeVisible()
    await expect(cardsButton(page)).toHaveCount(0)
    await expect(deckContent(page)).toBeVisible()
  })
})

test.describe('upgrading an existing install (DD-30)', () => {
  // These run the REAL migration chain: the seed leaves the version metadata at v5, so
  // WXT migrates on the extension's first read exactly as it would on a user's machine.
  // Nothing here calls the migration directly — the unit tests in
  // src/lib/storage/ui-state-repository.test.ts cover the rule case by case; this
  // covers that the chain is actually wired and reaches the screen.

  test('a deck left open on watch pages before the update is open on the dashboard after it', async ({
    openHome,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedLegacyUiStateV5(context, { cards_panel_open: true, dashboard_open: false })

    const page = await openHome()
    await waitForUi(page)

    // Either open means open (DD-30) — and the surface that never had it open shows it.
    await expect(deckContent(page)).toBeVisible()

    // The record moved to the new shape and the old keys are gone from disk.
    await expect.poll(() => readUiStateVersion(context)).toBe(6)
    const stored = await readUiState(context)
    expect(stored).toMatchObject({ deck_open: true })
    expect(stored).not.toHaveProperty('cards_panel_open')
    expect(stored).not.toHaveProperty('dashboard_open')
  })

  test('a deck left open on the dashboard before the update is open on a watch page after it', async ({
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedLegacyUiStateV5(context, { cards_panel_open: false, dashboard_open: true })

    const page = await openWatch(FIXTURE)
    await waitForUi(page)

    await expect(deckContent(page)).toBeVisible()
  })

  test('a user who had it closed on both surfaces still has it closed, and keeps every other setting', async ({
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedLegacyUiStateV5(context, {
      cards_panel_open: false,
      dashboard_open: false,
      current_video_only: true,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      sidebar_open: true,
    })

    const page = await openWatch(FIXTURE)
    await waitForUi(page)
    await expect(cardsButton(page)).toBeVisible()
    await expect(deckContent(page)).toHaveCount(0)

    // DD-30 through the upgrade: the four unrelated fields come out the other side
    // with the values the user had set, not with defaults.
    await expect.poll(() => readUiStateVersion(context)).toBe(6)
    expect(await readUiState(context)).toMatchObject({
      deck_open: false,
      current_video_only: true,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      sidebar_open: true,
    })
  })

  test('the migrated "current video only" filter is still applied to the deck it opens', async ({
    openWatch,
    context,
  }) => {
    // The behavioural half of DD-30: the filter did not merely survive as a stored
    // value, it still does its job on the surface that has one.
    await seedCards(context, [
      ...makeCards(1),
      // A second card from a DIFFERENT video. Built through `makeCard` rather than by
      // spreading and overwriting the id by hand: the helper mints a distinct, valid id,
      // which is the one detail a hand-written seed keeps getting wrong (see helpers.ts).
      makeCard(9999, { phrase_text: 'other video line', video_id: 'OTHER_VID' }),
    ])
    await seedLegacyUiStateV5(context, { cards_panel_open: true, current_video_only: true })

    const page = await openWatch(FIXTURE) // v=SMOKE_TEST
    await waitForUi(page)

    await expect(deckContent(page)).toBeVisible()
    await expect(page.getByText('other video line')).toHaveCount(0)
  })
})

test.describe('the two surfaces keep their own entry points and their own filter (DD-30)', () => {
  test('with the deck open on both, each surface still shows only its own opener', async ({
    openHome,
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true })

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(deckContent(watch)).toBeVisible()
    await expect(cardsButton(watch)).toBeVisible()
    await expect(dashboardTab(watch)).toHaveCount(0)

    const home = await openHome()
    await waitForUi(home)
    await expect(deckContent(home)).toBeVisible()
    await expect(dashboardTab(home)).toBeVisible()
    await expect(cardsButton(home)).toHaveCount(0)
  })

  test('the "This video only" filter is on the watch deck and absent from the dashboard deck', async ({
    openHome,
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true })

    const watch = await openWatch(FIXTURE)
    await waitForUi(watch)
    await expect(watch.getByRole('button', { name: 'This video only' })).toBeVisible()

    const home = await openHome()
    await waitForUi(home)
    await expect(deckContent(home)).toBeVisible()
    // No current video exists here, so the filter affordance is absent entirely.
    await expect(home.getByRole('button', { name: 'This video only' })).toHaveCount(0)
  })

  test('the dashboard tab is still shown at 0 cards even though the shared state says open', async ({
    openHome,
    context,
  }) => {
    // AC-81 under the new regime: discoverability at zero must not depend on the deck
    // state, and an open-but-empty deck must not swallow the tab.
    await seedUiState(context, { deck_open: true }) // no cards seeded
    const page = await openHome()
    await waitForUi(page)

    await expect(dashboardTab(page)).toBeVisible()
    await expect(dashboardTab(page)).toHaveText('')
    await expect(page.getByText('Your saved cards will be here')).toBeVisible()
  })

  test('the filter is per-surface state, not deck state — turning it on does not touch deck_open', async ({
    openWatch,
    context,
  }) => {
    await seedCards(context, makeCards(3))
    await seedUiState(context, { deck_open: true })

    const page = await openWatch(FIXTURE)
    await waitForUi(page)
    await page.getByRole('button', { name: 'This video only' }).click()

    await expect
      .poll(async () => (await storageGetAll(context)).ui)
      .toMatchObject({ current_video_only: true, deck_open: true })
    await expect(deckContent(page)).toBeVisible()
  })
})
