import { test, expect } from './fixtures'
import { seedCards, makeCards, seedSettings, selectCaption } from './helpers'

const RESOLVED = { translation_status: 'done' as const, translation_lang: 'en', translation: 'seeded translation' }

// Story 5.5 (AC-71): icon buttons across the redesign surfaces carry a native `title`
// tooltip as the accessibility baseline (the styled instant `.tip` label is the primary
// on-hover affordance; CSS opacity-on-hover is not meaningfully assertable headless, so
// we assert the a11y baseline — the title attribute — on the live surfaces).
test.describe('instant hover labels — title a11y baseline (5.5)', () => {
  test('the control-bar Cards button carries a Cards title (DD-15 surface)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch('youtube-watch-player-cards')
    const btn = page.getByRole('button', { name: 'Cards' })
    await expect(btn).toBeVisible()
    await expect(btn).toHaveAttribute('title', 'Cards')
  })

  test('the cards-panel header buttons carry titles', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch('youtube-watch-player-cards')
    await page.getByRole('button', { name: 'Cards' }).click()
    await expect(page.getByRole('button', { name: 'This video only' })).toHaveAttribute('title', 'This video only')
    await expect(page.getByRole('button', { name: 'Settings' }).first()).toHaveAttribute('title', 'Settings')
    await expect(page.getByRole('button', { name: 'Close' })).toHaveAttribute('title', 'Close')
  })

  test('the capture popup pill buttons carry titles', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByRole('button', { name: 'Play again' })).toHaveAttribute('title', 'Play again')
    await expect(popup.getByRole('button', { name: 'Loop' })).toHaveAttribute('title', 'Loop')
    await expect(popup.getByRole('button', { name: 'Save' })).toHaveAttribute('title', 'Save')
    await expect(popup.getByRole('button', { name: 'Close' })).toHaveAttribute('title', 'Close (Esc)')
  })

  test('at the card limit the Save button title becomes "Limit reached"', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, makeCards(100, RESOLVED)) // at the cap
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    // The Save button is relabelled + its title tracks the state.
    await expect(popup.getByRole('button', { name: 'Limit reached' })).toHaveAttribute('title', 'Limit reached')
  })
})
