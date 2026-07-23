import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedCards, makeCards, readCards, selectCaption, seedSettings } from './helpers'

// Native language pre-set so the first-run window never opens over the capture in
// the capture-based tests below.
test.beforeEach(async ({ context }) => {
  await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
})

// These tests are about the count/limit, not translation. Seed already-translated cards
// (a language IS set here) so the Story 6.3 AC-67 back-fill doesn't stamp + re-translate
// a fresh 100 in the background while the test deletes/saves.
const RESOLVED = { translation_status: 'done' as const, translation_lang: 'en', translation: 'seeded translation' }
const FIXTURE = 'youtube-watch-player-cards'

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

// Feed a captured transcript so the footer reports the count rather than "No subtitles".
async function injectTranscript(page: Page) {
  await page.evaluate(() => {
    window.postMessage(
      {
        source: 'sayagain-sniffer',
        type: 'timedtext-body',
        videoId: 'SMOKE_TEST',
        body: JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: 'hello world' }] }] }),
      },
      '*',
    )
  })
}

// Story 1.7 — the 100-card limit + remaining count, on the redesign surfaces (the sidebar
// was retired; the counter/limit notice now live in the CardsPanel footer + the capture
// popup). The steady-state footer count/limit wording is covered by cards-panel.spec;
// here are the reactive-on-delete + capture-popup enforcement paths.
test.describe('card limit & enforcement (1.7)', () => {
  test('the footer count updates immediately on delete', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3, RESOLVED))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await injectTranscript(page)
    await expect(page.getByText('3/100 cards')).toBeVisible()

    await page.getByRole('button', { name: 'Delete card' }).first().click()
    await expect(page.getByText('2/100 cards')).toBeVisible()
  })

  test('Save is blocked at 100 cards — no new write', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100, RESOLVED))
    const page = await openWatch(FIXTURE)
    await selectCaption(page)
    // Redesign (AC-15): the popup itself carries the limit display — Save is dimmed +
    // relabelled "Limit reached" with a "You've saved 100 cards" line, while Play again
    // and Loop stay active. No new card can be written.
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByText("You've saved 100 cards")).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Limit reached' })).toBeDisabled()
    await expect(popup.getByRole('button', { name: 'Play again' })).toBeEnabled()
    expect(await readCards(context)).toHaveLength(100)
  })

  test('deleting one card re-enables Save', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100, RESOLVED))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await page.getByRole('button', { name: 'Delete card' }).first().click()

    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await readCards(context)).length, { timeout: 5000 }).toBe(100)
  })
})
