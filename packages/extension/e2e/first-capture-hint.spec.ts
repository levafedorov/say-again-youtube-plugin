import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedCards, makeCards, selectCaption, seedSettings } from './helpers'

// Story 6.2 — the one-time first-capture coach hint. A soft-blue pill
// "Select a phrase to save it" is Teleported into the player's caption layer,
// pinned just above the subtitle line, teaching the core capture gesture. It
// appears ONLY before the user's first save, and only when there's a live
// transcript to point at; it retires permanently (persisted) on the first save
// or when dismissed. All against the local `youtube-watch-player-cards` snapshot.

const FIXTURE = 'youtube-watch-player-cards'
const HINT_TEXT = 'Select a phrase to save it'

async function waitForApp(page: Page) {
  await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()
}

// Flip transcriptStore.captured → true the way the main-world sniffer does, so the
// rolling strip (and thus the hint's anchor subtitle) is live.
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

test.describe('first-capture hint (6.2)', () => {
  test('shows the coach pill for a first-time user once a transcript is live', async ({ openWatch }) => {
    const page = await openWatch(FIXTURE) // no cards seeded → first-time user
    await waitForApp(page)

    // No transcript yet → nothing to point at, so the hint stays hidden.
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)

    await injectTranscript(page)
    await expect(page.getByText(HINT_TEXT)).toBeVisible()
  })

  test('dismissing the hint (X) hides it, and it stays gone after a reload', async ({ openWatch }) => {
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page)
    await expect(page.getByText(HINT_TEXT)).toBeVisible()

    // force: the pill bobs on an infinite CSS animation, so it never satisfies
    // Playwright's "element is stable" actionability wait — bypass it for the click.
    await page.getByRole('button', { name: 'Dismiss' }).click({ force: true })
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)

    // The "done" flag is persisted, so re-opening the watch page never brings it back.
    const page2 = await openWatch(FIXTURE)
    await waitForApp(page2)
    await injectTranscript(page2)
    await expect(page2.getByText(HINT_TEXT)).toHaveCount(0)
  })

  test('never shows for a returning user who already has saved cards', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2)) // prior saves exist
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page)

    // Even with a live transcript, someone who already has cards has learned the
    // gesture — the hint must not appear.
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)
  })

  test('the first save retires the hint (AC-64)', async ({ openWatch, context }) => {
    // A caption-bearing fixture (so a real capture+save is possible) + a native
    // language pre-set (so the first-run backdrop never blocks the Save click).
    await seedSettings(context, { hover_to_pause: true, native_language: 'en' })
    const page = await openWatch('youtube-watch-player')
    await waitForApp(page)
    // Feed a transcript (matches the native caption text) → captured=true → hint shows.
    await page.evaluate(() => {
      window.postMessage(
        {
          source: 'sayagain-sniffer',
          type: 'timedtext-body',
          body: JSON.stringify({ events: [{ tStartMs: 5000, segs: [{ utf8: 'Hello there general Kenobi' }] }] }),
        },
        '*',
      )
    })
    await expect(page.getByText(HINT_TEXT)).toBeVisible()

    // Capture a phrase and Save it — the first card retires the hint for good.
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)
  })

  test('does not resurrect after the user deletes every card', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(1)) // a prior save → the hint is already retired
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page)
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)

    // Delete the only card via the panel → back to zero cards, but the retirement is
    // permanent (the persisted flag), so the onboarding hint must NOT come back.
    await page.getByRole('button', { name: 'Cards' }).click()
    await page.getByRole('button', { name: 'Delete card' }).first().click()
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)
  })
})
