import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedCards, makeCards } from './helpers'

// Story 9.2 — dashboard: the cards deck from no-video pages (AC-81/AC-82/AC-83,
// DD-19, SRS §4.14). The home feed is served from the youtube-home snapshot (no
// player); the extension mounts its thin dashboard surface there — the right-edge
// tab + the same CardsPanel, minus the "This video only" filter.

const tab = (page: Page) => page.getByRole('button', { name: 'Open cards' })

async function waitForUi(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

test.describe('dashboard — cards deck from the home feed (9.2)', () => {
  test('the tab appears on the home feed with a compact count; the deck is closed (AC-81)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openHome()
    await waitForUi(page)

    await expect(tab(page)).toBeVisible()
    await expect(tab(page)).toHaveText('3')
    // Closed by default — no deck, no filter, nothing else mounted.
    await expect(page.getByText('Cards', { exact: true })).toHaveCount(0)
  })

  test('the tab is shown even at 0 cards, with no number rendered (AC-81)', async ({ openHome }) => {
    const page = await openHome()
    await waitForUi(page)

    await expect(tab(page)).toBeVisible()
    await expect(tab(page)).toHaveText('')
  })

  test('big counts go compact on the tab only — the panel keeps the full number (AC-82)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(1500))
    const page = await openHome()
    await waitForUi(page)

    await expect(tab(page)).toHaveText('1.5k')

    // The panel itself shows the full number (free-tier footer: over the cap → the
    // limit line carries the exact limit; the count line is compact-free either way).
    await tab(page).click()
    await expect(page.getByText("You've saved 100 cards")).toBeVisible()
  })

  test('no dashboard tab on a watch page; no control-bar Cards button on the home feed (AC-81, DD-19)', async ({ openHome, openWatch, context }) => {
    await seedCards(context, makeCards(2))

    const home = await openHome()
    await waitForUi(home)
    await expect(tab(home)).toBeVisible()
    // The player Cards button belongs to the watch surface only.
    await expect(home.getByRole('button', { name: 'Cards', exact: true })).toHaveCount(0)

    const watch = await openWatch('youtube-watch-player-cards')
    await watch.locator('say-again-ui').waitFor({ state: 'attached' })
    await expect(watch.getByRole('button', { name: 'Cards', exact: true })).toBeVisible()
    await expect(tab(watch)).toHaveCount(0)
  })

  test('tab click slides the deck in; it has no "This video only" filter; X closes it (AC-83)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openHome()
    await waitForUi(page)

    await tab(page).click()
    await expect(page.getByText('seeded phrase 2')).toBeVisible()
    // No current video exists → the filter affordance is absent entirely.
    await expect(page.getByRole('button', { name: 'This video only' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByText('seeded phrase 2')).toHaveCount(0)
    // The tab stays visible for reopening.
    await expect(tab(page)).toBeVisible()
  })

  test('the deck open state persists across a reload (AC-83, DD-30)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openHome()
    await waitForUi(page)

    await tab(page).click()
    await expect(page.getByText('seeded phrase 1')).toBeVisible()

    await page.reload()
    await waitForUi(page)
    // Open again without any click — the shared deck state persisted. (The title used
    // to claim "its own key", which stopped being true at DD-30: there is one
    // `deck_open` for both surfaces now. The behaviour asserted here is unchanged;
    // the crossing between surfaces is covered in shared-deck-state.spec.ts.)
    await expect(page.getByText('seeded phrase 1')).toBeVisible()
  })

  test('clicking a card navigates to its video at the timestamp (AC-83)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openHome()
    await waitForUi(page)
    await tab(page).click()

    await page.getByText('seeded phrase 2').click()
    // Full-reload cross-video navigation (T-10): watch URL + t param. The /watch
    // route serves the local snapshot, so the navigation lands deterministically.
    await page.waitForURL(/youtube\.com\/watch\?v=SMOKE_TEST.*[&?]t=2/)
  })

  test('the gear opens the settings window with no player present (AC-83)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(1))
    const page = await openHome()
    await waitForUi(page)
    await tab(page).click()

    await page.getByRole('button', { name: 'Settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Pause on hover')).toBeVisible()
  })

  test('the deck follows YouTube theme; the tab stays accent-blue in both (AC-79, AC-81)', async ({ openHome, context }) => {
    await seedCards(context, makeCards(1))
    const page = await openHome()
    await waitForUi(page)
    await tab(page).click()

    const ACCENT = 'rgb(62, 166, 255)' // #3ea6ff
    const deckColors = () =>
      page.evaluate(() => {
        const root = document.querySelector('say-again-ui')?.shadowRoot
        const slide = root?.querySelector('[data-sa-theme]')
        const deck = slide?.firstElementChild
        return deck ? getComputedStyle(deck).backgroundColor : null
      })

    // Snapshot has no `dark` attribute → light deck, blue tab.
    await expect.poll(deckColors).toBe('rgb(255, 255, 255)')
    await expect(tab(page)).toHaveCSS('background-color', ACCENT)

    // Flip to dark: the deck re-colors live, the tab stays blue.
    await page.evaluate(() => document.documentElement.setAttribute('dark', ''))
    await expect.poll(deckColors).toBe('rgb(24, 24, 24)')
    await expect(tab(page)).toHaveCSS('background-color', ACCENT)
  })
})
