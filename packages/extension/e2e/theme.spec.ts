import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedCards, makeCards } from './helpers'

// Story 9.1 — theme follows YouTube (AC-79/AC-80, DD-18, SRS §4.15).
//
// YouTube marks dark mode with the `dark` attribute on <html>. The snapshot
// pages ship WITHOUT it, so the default e2e page is exactly real YouTube's
// light mode; tests flip the attribute with page.evaluate — the same signal a
// real theme switch produces (no reload, the extension's MutationObserver picks
// it up live).
const FIXTURE = 'youtube-watch-player-cards'

// Shared token values (lib/theme/theme-tokens.css) as computed colors.
const DARK_PANEL_BG = 'rgb(24, 24, 24)' // --sa-bg dark  #181818
const LIGHT_PANEL_BG = 'rgb(255, 255, 255)' // --sa-bg light #fff
const DARK_TEXT = 'rgb(255, 255, 255)' // --sa-text dark #fff
const LIGHT_TEXT = 'rgb(15, 15, 15)' // --sa-text light #0f0f0f
const DARK_SHEET_BG = 'rgb(32, 32, 32)' // --sa-sheet-bg dark #202020

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

// The cards panel's themed root is the slide wrapper carrying data-sa-theme
// (content App.vue); its first element child is the CardsPanel .deck.
async function panelColors(page: Page): Promise<{ theme: string | null; bg: string; text: string } | null> {
  return page.evaluate(() => {
    const root = document.querySelector('say-again-ui')?.shadowRoot
    const slide = root?.querySelector('[data-sa-theme]')
    const deck = slide?.firstElementChild
    if (!slide || !deck) return null
    const cs = getComputedStyle(deck)
    return { theme: slide.getAttribute('data-sa-theme'), bg: cs.backgroundColor, text: cs.color }
  })
}

function setYouTubeDark(page: Page, dark: boolean): Promise<void> {
  return page.evaluate((on) => {
    if (on) document.documentElement.setAttribute('dark', '')
    else document.documentElement.removeAttribute('dark')
  }, dark)
}

test.describe('theme follows YouTube (9.1)', () => {
  test('no dark attribute → the cards panel renders light (AC-79)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    expect(await panelColors(page)).toEqual({ theme: 'light', bg: LIGHT_PANEL_BG, text: LIGHT_TEXT })
  })

  test('html[dark] set before opening → the cards panel renders dark (AC-79)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await setYouTubeDark(page, true)
    await openPanel(page)

    expect(await panelColors(page)).toEqual({ theme: 'dark', bg: DARK_PANEL_BG, text: DARK_TEXT })
  })

  test('flipping YouTube theme re-colors the OPEN panel live, both ways (AC-79)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    expect((await panelColors(page))?.bg).toBe(LIGHT_PANEL_BG)

    // Light → dark with the panel open: no remount, the observer re-colors it.
    await setYouTubeDark(page, true)
    await expect.poll(async () => (await panelColors(page))?.bg).toBe(DARK_PANEL_BG)

    // And back dark → light.
    await setYouTubeDark(page, false)
    await expect.poll(async () => (await panelColors(page))?.bg).toBe(LIGHT_PANEL_BG)
  })

  test('the settings window over the player stays dark in light theme (AC-80)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE) // light: no dark attribute
    await openPanel(page)
    await page.getByRole('button', { name: 'Settings' }).click()

    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()
    // The sheet (the dialog's first child) keeps the dark palette: over-video
    // surfaces never theme — like YouTube's own player menus.
    const sheet = await dialog.evaluate((modal) => {
      const el = modal.firstElementChild
      return {
        theme: modal.getAttribute('data-sa-theme'),
        bg: el ? getComputedStyle(el).backgroundColor : null,
      }
    })
    expect(sheet).toEqual({ theme: 'dark', bg: DARK_SHEET_BG })
  })
})
