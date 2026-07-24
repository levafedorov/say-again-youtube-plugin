import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSettings } from './helpers'

// Story 8.3 (FR30, AC-78) — while the capture card's fragment is looped/replayed,
// the phrase INSIDE the card wears the same warm-sand karaoke pill as the strip,
// resting on the phrase's last word through the loop's silent gap; no pill when
// playback is not active. Same ASR fixture/transcript as strip.spec.ts.
const FIXTURE = 'youtube-watch-player-cards'
const SAND = 'rgb(236, 199, 156)' // #ecc79c warm-sand karaoke pill

const LINE1 = 'alpha bravo charlie delta'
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

async function setClock(page: Page, seconds: number) {
  await page.evaluate((s) => {
    ;(document.querySelector('video') as HTMLVideoElement).currentTime = s
  }, seconds)
}

// The sand-highlighted word INSIDE the capture card dialog (null = no pill).
function cardSandWordText(page: Page): Promise<string | null> {
  return page
    .getByRole('dialog', { name: 'Saved phrase' })
    .evaluate((dialog, sand) => {
      for (const el of Array.from(dialog.querySelectorAll('span'))) {
        if (getComputedStyle(el).backgroundColor === sand) return (el.textContent ?? '').trim()
      }
      return null
    }, SAND)
}

test.describe('in-card sand karaoke during loop/replay (8.3)', () => {
  test('the card phrase wears the sand pill during Loop and rests on the last word in the gap (AC-78)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await postStripTranscript(page, ASR_BODY)
    await expect(page.getByText(LINE1)).toBeVisible()

    // Drag-select "alpha bravo charlie" from the live strip line.
    await setClock(page, 0.3)
    const alpha = page.getByText(LINE1).locator('span', { hasText: 'alpha' }).first()
    const charlie = page.getByText(LINE1).locator('span', { hasText: 'charlie' }).first()
    const a = await alpha.boundingBox()
    const c = await charlie.boundingBox()
    expect(a).not.toBeNull()
    expect(c).not.toBeNull()
    await page.mouse.move(a!.x + 2, a!.y + a!.height / 2)
    await page.mouse.down()
    await page.mouse.move(c!.x + c!.width - 2, c!.y + c!.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

    // No pill in the card before any fragment playback (karaoke index −1).
    expect(await cardSandWordText(page)).toBeNull()

    // Loop the phrase. The fixture <video> has no media, so its clock never advances
    // on its own — drive it manually (the same setClock discipline as strip.spec.ts)
    // and watch the in-card pill track the words.
    await page.getByRole('button', { name: 'Loop' }).click()
    // Loop seeks to the phrase start (0s) → the first word wears the pill.
    await expect.poll(() => cardSandWordText(page)).toBe('alpha')
    // At 0.35s "bravo" (300ms) is being spoken; at 0.65s — "charlie" (600ms), the
    // phrase's last word, where the pill also rests through the silent gap.
    await setClock(page, 0.35)
    await expect.poll(() => cardSandWordText(page)).toBe('bravo')
    await setClock(page, 0.65)
    await expect.poll(() => cardSandWordText(page)).toBe('charlie')

    // Stopping the loop removes the pill (no highlight when playback is inactive).
    await page.getByRole('button', { name: 'Loop' }).click()
    await expect.poll(() => cardSandWordText(page)).toBeNull()
  })

  test('a line-level (whole-block) track degrades to the plain phrase — no word spans, no pill (AC-78 degrade)', async ({
    openWatch,
    context,
  }) => {
    // Whole-block json3: one seg per event, all words share the cue start — no
    // per-word signal, so the card must render the plain phrase (never a highlight
    // that would jump straight to the last word and stick).
    const BLOCK_LINE = 'kilo lima mike november oscar'
    const BLOCK_BODY = {
      events: [
        { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: BLOCK_LINE }] },
        { tStartMs: 2000, dDurationMs: 2000, segs: [{ utf8: 'papa quebec romeo sierra tango' }] },
      ],
    }
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await postStripTranscript(page, BLOCK_BODY)
    await expect(page.getByText(BLOCK_LINE)).toBeVisible()

    // Drag-select the whole current line from the strip.
    await setClock(page, 0.3)
    const line = page.getByText(BLOCK_LINE)
    const box = await line.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + 2, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width - 2, box!.y + box!.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

    // The phrase paragraph is plain text — no per-word spans were rendered at all.
    const phraseSpans = await page
      .getByRole('dialog', { name: 'Saved phrase' })
      .evaluate((d) => d.querySelector('p')!.querySelectorAll('span').length)
    expect(phraseSpans).toBe(0)
  })
})
