import { test, expect } from './fixtures'
import { selectCaption, seedSettings } from './helpers'

const REPLAY_ERROR = "Couldn't replay — player not found."

// Story 1.3 — replay from the phrase card. The actual seek (video jumps to the
// phrase) needs a playable <video> and stays out of this suite; here we cover
// the DOM-observable parts: the card stays open across Play, and the
// non-blocking error path when no <video> is present.
test.describe('replay from the phrase card (1.3)', () => {
  test.beforeEach(async ({ context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
  })

  test('Play keeps the card open and shows no error when the player is present', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)

    const play = page.getByRole('button', { name: 'Play again' })
    await play.click()
    await expect(play).toBeVisible() // card stays open
    await expect(page.getByText(REPLAY_ERROR)).toHaveCount(0)

    await play.click() // repeated replay — still open, still no error
    await expect(play).toBeVisible()
    await expect(page.getByText(REPLAY_ERROR)).toHaveCount(0)
  })

  test('Play shows a non-blocking error when the player video is missing', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player-novideo')
    await selectCaption(page)

    await page.getByRole('button', { name: 'Play again' }).click()
    await expect(page.getByText(REPLAY_ERROR)).toBeVisible()
    // Non-blocking: the card stays open so the user can try again.
    await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible()
  })

  // A source-less <video> still holds an assigned currentTime (the HTML "default
  // playback position"), so we can assert the seek target directly.
  test('Play seeks the video to the fallback timestamp (no transcript)', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    // Player at t=10; with no transcript, replay time = currentTime - 0.75 (fallback head-start).
    await page.evaluate(() => {
      ;(document.querySelector('video') as HTMLVideoElement).currentTime = 10
    })
    await selectCaption(page)
    await page.getByRole('button', { name: 'Play again' }).click()

    const t = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
    expect(t).toBeCloseTo(9.25, 2)
  })

  test('Play seeks to the spoken time from the transcript (timedtext)', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    // Wait for the app (the timing source registers its window 'message' listener
    // in onMounted) before posting the sniffer's transcript body.
    await page.getByRole('button', { name: /SayAgain panel/ }).first().waitFor()
    await page.evaluate(() => {
      window.postMessage(
        {
          source: 'sayagain-sniffer',
          type: 'timedtext-body',
          // PER-WORD (each word its own tOffsetMs) so the popup keeps Play again — the
          // first word "Hello" is spoken at 5000 ms, which is what the replay seeks to.
          body: JSON.stringify({
            events: [
              {
                tStartMs: 5000,
                segs: [
                  { utf8: 'Hello', tOffsetMs: 0 },
                  { utf8: 'there', tOffsetMs: 300 },
                  { utf8: 'general', tOffsetMs: 600 },
                  { utf8: 'Kenobi', tOffsetMs: 900 },
                ],
              },
            ],
          }),
        },
        '*',
      )
    })
    await selectCaption(page)
    await page.getByRole('button', { name: 'Play again' }).click()

    // Word spoken at 5000 ms → replay = 5.0 − 0.3 head-start = 4.7 s.
    const t = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
    expect(t).toBeCloseTo(4.7, 1)
  })
})
