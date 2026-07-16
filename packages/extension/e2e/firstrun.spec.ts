import { test, expect } from './fixtures'
import { dragSelectCaption, backendState, seedCards, makeCard, readCards } from './helpers'

// Story 6.3 — first-run language window (replaces the MVP Story 2.4 prompt). No native
// language is seeded, so the FIRST captured phrase opens the "Choose your language"
// window over the video INSTEAD of translating (AC-48). Closing it is not a trap — the
// capture popup then opens with a "Choose language" chip (AC-66); and a card saved
// before a language was set fills in once one is chosen (AC-67).
const DIALOG = { name: 'Choose your language' }

test.describe('first-run language window (6.3)', () => {
  test('opens on the first no-language capture and sends no translation request', async ({ openWatch, request }) => {
    const page = await openWatch('youtube-watch-player')
    await dragSelectCaption(page)

    await expect(page.getByRole('dialog', DIALOG)).toBeVisible()
    // The window shows INSTEAD of the capture popup (mutually exclusive) — AC-48.
    await expect(page.getByRole('button', { name: 'Play again' })).toHaveCount(0)
    expect((await backendState(request)).counts.translate).toBe(0)
  })

  test('choosing a language closes the window and translates the phrase in it', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await dragSelectCaption(page)

    const dialog = page.getByRole('dialog', DIALOG)
    await dialog.getByPlaceholder('Start typing a language…').fill('Russian')
    await dialog.getByRole('button', { name: 'Russian' }).click()

    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('[ru] Hello there general Kenobi')).toBeVisible()
  })

  test('closing the window is not a trap: the popup opens with the chip and Save still works', async ({ openWatch, request, context }) => {
    const page = await openWatch('youtube-watch-player')
    await dragSelectCaption(page)

    const dialog = page.getByRole('dialog', DIALOG)
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)

    // The capture popup now shows the quiet "Choose language" chip; Save still works,
    // storing the card with no language (no translation requested) — AC-66.
    await expect(page.getByRole('button', { name: 'Choose language' })).toBeVisible()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await readCards(context)).length).toBe(1)
    expect((await backendState(request)).counts.translate).toBe(0)
  })

  test('after a skip, the next selection opens the popup chip directly, not the window', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await dragSelectCaption(page)
    // Skip the window once (it's a one-time prompt).
    await page.getByRole('dialog', DIALOG).getByRole('button', { name: 'Close' }).click()
    // Dismiss the popup (Esc clears the selection now the window is closed), then
    // capture again — the window must NOT reappear; the chip is the recovery path.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Choose language' })).toHaveCount(0)

    await dragSelectCaption(page)
    await expect(page.getByRole('dialog', DIALOG)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Choose language' })).toBeVisible()
  })

  test('the chip re-opens the same language window (AC-66 recovery)', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await dragSelectCaption(page)
    await page.getByRole('dialog', DIALOG).getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: 'Choose language' }).click()
    await expect(page.getByRole('dialog', DIALOG)).toBeVisible()
  })

  test('AC-67: a card saved before a language was set fills in once a language is chosen', async ({ openWatch, context }) => {
    // A seeded card with no language (translation_lang=null, pending) on this video.
    await seedCards(context, [makeCard(1, { phrase_text: 'saved before language' })])
    const page = await openWatch('youtube-watch-player-cards') // has the Cards panel + a caption

    // Before: the panel shows the "Set language to translate" affordance.
    await page.getByRole('button', { name: 'Cards' }).click()
    await expect(page.getByText('Set language to translate')).toBeVisible()
    await page.getByRole('button', { name: 'Cards' }).click() // close the panel

    // Choose a language via the first-run window (a fresh capture opens it).
    await dragSelectCaption(page)
    const dialog = page.getByRole('dialog', DIALOG)
    await dialog.getByPlaceholder('Start typing a language…').fill('Russian')
    await dialog.getByRole('button', { name: 'Russian' }).click()
    await expect(dialog).toHaveCount(0)

    // After: the once-stuck card is no longer "Set language to translate" — the chosen
    // language was back-filled onto it and the background retry translates it.
    await page.getByRole('button', { name: 'Cards' }).click()
    await expect(page.getByText('Set language to translate')).toHaveCount(0)
    await expect(page.getByText('[ru] saved before language')).toBeVisible()
  })
})
