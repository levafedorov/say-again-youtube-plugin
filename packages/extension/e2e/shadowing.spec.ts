import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSettings, selectCaption, analyticsRequests, readAnalyticsQueue } from './helpers'
import type { BrowserContext, APIRequestContext } from '@playwright/test'

// EXP-01 (AI shadowing) — after a strip line is replayed, a panel offers "repeat it out
// loud" and scores what the viewer said against that line.
//
// WHAT IS NOT HERE. The microphone half is not covered: Chrome's Web Speech API records
// real audio and sends it to Google's servers, and this harness is offline by
// construction. The scoring — the part that decides what the viewer sees — is unit
// tested in `src/lib/shadowing/score.test.ts` against the same words, and the language
// it listens for — the caption track's own — in `src/lib/shadowing/lang.test.ts` and
// `src/stores/transcript-lang.test.ts`. What IS covered
// here is everything between the click and the microphone: that the panel opens on the
// line that was replayed, offers the two controls, and gets out of the way.
const FIXTURE = 'youtube-watch-player-cards'
const LINE1 = 'alpha bravo charlie delta'
const LINE2 = 'echo foxtrot golf hotel india'

const ASR_BODY = {
  events: [
    {
      tStartMs: 0,
      segs: [
        { utf8: 'alpha', tOffsetMs: 0 },
        { utf8: 'bravo', tOffsetMs: 300 },
        { utf8: 'charlie', tOffsetMs: 600 },
        { utf8: 'delta', tOffsetMs: 900 },
        { utf8: 'echo', tOffsetMs: 2000 },
        { utf8: 'foxtrot', tOffsetMs: 2300 },
        { utf8: 'golf', tOffsetMs: 2600 },
        { utf8: 'hotel', tOffsetMs: 2900 },
        { utf8: 'india', tOffsetMs: 3200 },
      ],
    },
  ],
}

async function waitForApp(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

async function postStripTranscript(page: Page, body: unknown, videoId = 'SMOKE_TEST') {
  await page.evaluate(
    ({ body, videoId }) => {
      window.postMessage(
        { source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body: JSON.stringify(body) },
        '*',
      )
    },
    { body, videoId },
  )
}

const strip = (page: Page) => page.locator('[data-sayagain-strip]')
const repeat = (page: Page) => page.getByRole('button', { name: 'Repeat it' })
const listen = (page: Page) => page.getByRole('button', { name: 'Listen' })

async function stripWithTranscript(openWatch: (f: string) => Promise<Page>, context: unknown) {
  await seedSettings(context as never, { hover_to_pause: false, native_language: 'en' })
  const page = await openWatch(FIXTURE)
  await waitForApp(page)
  await postStripTranscript(page, ASR_BODY)
  await expect(strip(page)).toHaveCount(1)
  return page
}

test.describe('AI shadowing (EXP-01)', () => {
  test('the panel stays away until a line is replayed', async ({ openWatch, context }) => {
    const page = await stripWithTranscript(openWatch, context)
    await expect(repeat(page)).toHaveCount(0)
  })

  test('clicking a line opens the shadowing panel on THAT line', async ({ openWatch, context }) => {
    const page = await stripWithTranscript(openWatch, context)

    await page.getByText(LINE2).click()

    await expect(repeat(page)).toBeVisible()
    await expect(listen(page)).toBeVisible()
    // The panel shows the line that was just replayed — not the live one.
    await expect(page.getByText(LINE2)).toHaveCount(2) // the strip line + the panel's copy
  })

  test('Listen replays the same line the panel is offering, not whatever is live now', async ({
    openWatch,
    context,
  }) => {
    const page = await stripWithTranscript(openWatch, context)

    await page.getByText(LINE2).click() // cue start 2000ms
    await expect(repeat(page)).toBeVisible()

    // Drag the clock back to line 1 — the panel must still replay line 2.
    await page.evaluate(() => {
      ;(document.querySelector('video') as HTMLVideoElement).currentTime = 0
    })
    await listen(page).click()

    await expect
      .poll(() => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime))
      .toBeGreaterThanOrEqual(1.9)
  })

  test('the capture card offers the same repeat-out-loud control on the picked phrase', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch('youtube-watch-player')
    await page.locator('say-again-ui').waitFor({ state: 'attached' })

    await selectCaption(page)

    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByRole('button', { name: 'Repeat it' })).toBeVisible()
    // The card prints the phrase itself and has its own replay, so the control must not
    // duplicate either of them.
    await expect(popup.getByRole('button', { name: 'Listen' })).toHaveCount(0)
    await expect(popup.getByText('Hello there general Kenobi', { exact: true })).toHaveCount(1)
  })

  test('pressing the microphone is counted, on the strip and on the card alike', async ({
    openWatch,
    context,
    request,
  }) => {
    // The event names are a closed union shared with the backend, and a name that is not
    // in it is DROPPED SILENTLY by the scrubber — the failure this covers is not a crash
    // but an experiment that reports nothing while looking fine.
    const page = await stripWithTranscript(openWatch, context)
    await page.getByText(LINE1).click()
    await repeat(page).click()

    await expect
      .poll(() => surfacesOf(context, request, 'shadowing_started'))
      .toContain('strip_panel')

    const card = await openWatch('youtube-watch-player')
    await card.locator('say-again-ui').waitFor({ state: 'attached' })
    await selectCaption(card)
    await card.getByRole('dialog', { name: 'Saved phrase' }).getByRole('button', { name: 'Repeat it' }).click()

    await expect
      .poll(() => surfacesOf(context, request, 'shadowing_started'))
      .toContain('capture_card')
  })

  test('the close button puts the panel away and leaves the strip working', async ({
    openWatch,
    context,
  }) => {
    const page = await stripWithTranscript(openWatch, context)
    await page.getByText(LINE1).click()
    await expect(repeat(page)).toBeVisible()

    await page.getByRole('button', { name: 'Close' }).click()

    await expect(repeat(page)).toHaveCount(0)
    await expect(page.getByText(LINE1)).toBeVisible()
  })
})

/** The `surface` of every queued-or-sent event with this name — whether it is still on
 *  disk or already in a batch on its way out. */
async function surfacesOf(
  context: BrowserContext,
  request: APIRequestContext,
  name: string,
): Promise<string[]> {
  const everywhere = [
    ...(await readAnalyticsQueue(context)),
    ...(await analyticsRequests(request)).flatMap((b) => b.events ?? []),
  ].filter((e) => e.name === name)
  return everywhere.map((e) => String(e.props?.surface ?? ''))
}
