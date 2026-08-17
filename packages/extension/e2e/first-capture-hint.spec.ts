import { test, expect } from './fixtures'
import type { BrowserContext, Page } from '@playwright/test'
import { makeCards, selectCaption, seedCards, seedSettings, storageSet } from './helpers'

// Mark the first-capture hint as already retired (dismissed/saved/first-session-done in a
// prior session) by seeding the persisted local:ui flag. The redesign ties the hint to
// the FIRST SESSION, not the card count, so this is how a "returning user" is set up.
function seedHintDone(context: BrowserContext) {
  return storageSet(context, {
    ui: {
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: true,
      first_run_language_prompted: false,
      cards_panel_open: false,
    },
    ui$: { v: 4 },
  })
}

// Story 6.2 — the one-time first-capture coach hint. A soft-blue pill
// "Select a phrase to save it" is Teleported into the player's caption layer,
// pinned just above the subtitle line, teaching the core capture gesture. It
// appears ONLY before the user's first save, and only when there's a live
// transcript to point at; it retires permanently (persisted) on the first save
// or when dismissed. All against the local `youtube-watch-player-cards` snapshot.

const FIXTURE = 'youtube-watch-player-cards'
const HINT_TEXT = 'Select a phrase to save it'

async function waitForApp(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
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

  test('never shows once retired in a prior session (persisted flag, not card count)', async ({ openWatch, context }) => {
    await seedHintDone(context) // the hint was already dismissed/saved/seen before
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page)

    // Even with a live transcript, a returning user (first_capture_hint_done persisted)
    // never sees the onboarding hint again — it's a first-session, one-time affordance.
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)
  })

  test('opening the capture card retires the hint (AC-64) — before any save', async ({ openWatch, context }) => {
    // A caption-bearing fixture (so a real capture is possible) + a native language pre-set
    // (so the first-run backdrop never blocks the capture popup).
    await seedSettings(context, { hover_to_pause: true, native_language: 'en' })
    const page = await openWatch('youtube-watch-player')
    await waitForApp(page)
    // Feed a transcript (matches the native caption text) → captured=true → hint shows.
    //
    // `videoId` is REQUIRED and must be the id this page was opened with (openWatch's
    // default, `SMOKE_TEST`). Since DD-43 the transcript store refuses an arrival that
    // names no video — that guard is what stops the pre-roll ADVERTISEMENT's own caption
    // track being adopted as this video's transcript (DW-147's sibling defect, shipped in
    // 1.2.2). An untagged message like the one that used to be here is a shape the real
    // sniffer cannot produce: it tags every body with `videoIdOf(url) || pageVideoId()`
    // (`timedtext-sniffer.content.ts:182`), and a watch page always carries `?v=`. Without
    // the id this test failed on the trunk for three days and nobody could tell whether the
    // product or the fixture was wrong — see DW-169.
    await page.evaluate(() => {
      window.postMessage(
        {
          source: 'sayagain-sniffer',
          type: 'timedtext-body',
          videoId: 'SMOKE_TEST',
          body: JSON.stringify({ events: [{ tStartMs: 5000, segs: [{ utf8: 'Hello there general Kenobi' }] }] }),
        },
        '*',
      )
    })
    await expect(page.getByText(HINT_TEXT)).toBeVisible()

    // Just selecting a phrase (opening the capture card) means the gesture is learned, so
    // the hint retires immediately — no Save needed (redesign fix).
    await selectCaption(page)
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)
  })

  test('does not resurrect after the user deletes every card (retirement is not card-count based)', async ({
    openWatch,
    context,
  }) => {
    // A returning user (hint already retired) who happens to have one saved card.
    await seedHintDone(context)
    await seedCards(context, makeCards(1))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page)
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)

    // Delete the only card via the panel → back to zero cards. Retirement is a persisted
    // flag, NOT the live card count (Lev's fix #12), so the hint must stay gone.
    await page.getByRole('button', { name: 'Cards' }).click()
    await page.getByRole('button', { name: 'Delete card' }).first().click()
    await expect(page.getByText(HINT_TEXT)).toHaveCount(0)
  })
})
