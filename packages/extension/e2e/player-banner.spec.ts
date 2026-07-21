import { test, expect } from './fixtures'
import {
  selectCaption,
  seedSettings,
  seedCards,
  makeCards,
  seedSignedIn,
  configureBackend,
} from './helpers'
import type { Page } from '@playwright/test'

// Story 6.1 — the player notice banner: a single top-center notice inside the player,
// chosen by a fixed priority (saved → limit → no-subtitles → offline). Each state is
// driven from real store state, so these tests seed that state and assert the notice
// paints (or hides) — the redesign replacement for the old body-level ".degraded"
// "Saved." / "Limit reached …" lines.

const CAPTION = 'Hello there general Kenobi'

// Wait for the app to mount (its window 'message' listener is registered in onMounted),
// then hand the transcript store a body via the sniffer channel — the same trick
// replay.spec uses. This flips `captured` true, which SUPPRESSES the no-subtitles notice
// so a lower-priority notice (offline) can surface, and keeps the saved test focused.
async function postTranscript(page: Page): Promise<void> {
  await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()
  await page.evaluate((text) => {
    window.postMessage(
      {
        source: 'sayagain-sniffer',
        type: 'timedtext-body',
        body: JSON.stringify({ events: [{ tStartMs: 5000, segs: [{ utf8: text }] }] }),
      },
      '*',
    )
  }, CAPTION)
}

test.describe('player notice banner (6.1)', () => {
  test('a Save raises the "Saved!" notice, which auto-hides (~2s)', async ({ openWatch, context }) => {
    // Native language pre-set so the first-run backdrop never blocks the Save click.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player')
    await postTranscript(page) // keep this to the saved→hide transition (no no-subtitles)

    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()

    const saved = page.getByText('Saved!')
    await expect(saved).toBeVisible()
    // PlayerBanner self-dismisses 'saved' after ~2s; allow margin.
    await expect(saved).toBeHidden({ timeout: 5000 })
  })

  test('at the 100-card cap the "limit" notice offers Go Pro', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100))
    const page = await openWatch('youtube-watch-player')
    await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()

    // The banner carries the same wording as the popup/panel footer.
    await expect(page.getByText("You've saved 100 cards")).toBeVisible()
    await expect(page.getByRole('button', { name: 'Go Pro' })).toBeVisible()
  })

  test('a signed-in user whose profile is unreachable sees the "offline" notice', async ({
    openWatch,
    context,
    request,
  }) => {
    // Signed in, but GET /profile 503s → settings go read-only (editable=false).
    await configureBackend(request, { profileGet: { mode: 'unavailable' } })
    await seedSignedIn(context, { pro: false })
    const page = await openWatch('youtube-watch-player')
    // Suppress the (higher-priority) no-subtitles notice so offline can surface.
    await postTranscript(page)

    await expect(page.getByText('saved on your device')).toBeVisible()
  })

  test('an anonymous user whose translate fails offline sees a plain "Offline" notice', async ({ openWatch, context, request }) => {
    // Anonymous (no session). A native language is set so a selection translates instead
    // of opening the first-run window; the backend 503s so the translate fails offline.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await configureBackend(request, { translate: { mode: 'unavailable' } })
    const page = await openWatch('youtube-watch-player')
    await postTranscript(page) // suppress the higher-priority no-subtitles notice

    await selectCaption(page)

    // Plain "Offline" — NOT the signed-in "saved on your device" cloud framing (an anon
    // never syncs to the cloud, online or off).
    await expect(page.getByText('Offline', { exact: true })).toBeVisible()
    await expect(page.getByText('saved on your device')).toHaveCount(0)
  })

  test('a video with no transcript shows the "no-subtitles" notice, dismissible', async ({ openWatch }) => {
    // A player with a <video> but no captions and no timedtext body → captured stays
    // false; after the settle delay the notice appears.
    const page = await openWatch('youtube-watch-player-nosubs')
    await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()

    const notice = page.getByText('No subtitles here')
    await expect(notice).toBeVisible({ timeout: 8000 }) // settle delay is ~4s

    // Dismissible for the current mount.
    await page.getByRole('button', { name: 'Dismiss' }).click()
    await expect(notice).toBeHidden()
  })
})
