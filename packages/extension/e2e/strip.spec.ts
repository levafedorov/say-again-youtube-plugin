import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSettings } from './helpers'

// Epic 7 — the rolling subtitle strip. The strip renders OUR own lines in place of the
// native caption line, driven by the transcript store (fed via the sniffer channel) +
// the playback clock (video.currentTime). All against the local
// `youtube-watch-player-cards` snapshot (sized player + <video> + caption anchor +
// control bar), so the strip host, the clock, and the ↓ Now control all have anchors.
const FIXTURE = 'youtube-watch-player-cards'
const SAND = 'rgb(236, 199, 156)' // #ecc79c warm-sand karaoke pill

// Per-word ASR body: 2 cues (a ≥700ms start-to-start gap after "kenobi" breaks the
// line), 9 words → perWord true → karaoke. videoId MUST match the ?v= (SMOKE_TEST) or
// the never-worse-than-native floor keeps the strip off.
// Distinct words that do NOT appear in the fixture's native caption line ("Hello there
// general Kenobi") so getByText matches only OUR strip, not the (hidden) native line.
const LINE1 = 'alpha bravo charlie delta'
const LINE2 = 'echo foxtrot golf hotel india'

// A WHOLE-BLOCK (line-level) track: each json3 event is one seg holding a whole phrase at a
// single tStartMs — NO per-word tOffsetMs — the way manual / incognito captions arrive. All
// words in a block share one start time, so it must read as line-level (no karaoke pill).
const BLOCK_LINE1 = 'kilo lima mike november oscar'
const BLOCK_LINE2 = 'papa quebec romeo sierra tango'
const BLOCK_BODY = {
  events: [
    { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: BLOCK_LINE1 }] },
    { tStartMs: 2000, dDurationMs: 2000, segs: [{ utf8: BLOCK_LINE2 }] },
  ],
}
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

// Feed a transcript the way the main-world sniffer does — WITH videoId (the whole point
// vs the other helpers): the floor needs store.videoId === the current ?v=.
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

// Move the playback clock; the strip reads video.currentTime every rAF.
async function setClock(page: Page, seconds: number) {
  await page.evaluate((s) => {
    ;(document.querySelector('video') as HTMLVideoElement).currentTime = s
  }, seconds)
}

const strip = (page: Page) => page.locator('[data-sayagain-strip]')

test.describe('rolling subtitle strip (Epic 7)', () => {
  test('renders our own strip with the transcript lines when a matching transcript is live (7.1)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    // No strip lines before a transcript arrives (the host is click-through/empty).
    await expect(page.getByText(LINE1)).toHaveCount(0)

    await postStripTranscript(page, ASR_BODY)
    // The strip draws OUR line inside the player (host shadow, pierced by Playwright).
    await expect(page.getByText(LINE1)).toBeVisible()
  })

  test('the strip stays off (native kept) when the transcript is for a different video (floor, 7.3)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE) // ?v=SMOKE_TEST
    await waitForApp(page)

    await postStripTranscript(page, ASR_BODY, 'OTHER_VIDEO') // videoId mismatch
    // Never-worse-than-native: the strip must not draw another video's lines.
    await expect(page.getByText(LINE1)).toHaveCount(0)
  })

  test('ASR captions get the warm-sand karaoke pill; it advances with the clock (7.2)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // At 0.6s the spoken word is "charlie" → it wears the warm-sand pill.
    await setClock(page, 0.6)
    await expect
      .poll(() => sandWordText(page))
      .toBe('charlie')
    // At 0.9s the highlight moves to "delta".
    await setClock(page, 0.9)
    await expect
      .poll(() => sandWordText(page))
      .toBe('delta')
  })

  test('non-current lines sit on a fully opaque black plate; only the text dims (8.1, AC-75)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await setClock(page, 0.1) // line 1 is live → line 2 is a non-current neighbour
    await expect(page.getByText(LINE2)).toBeVisible()

    const styles = await page.getByText(LINE2).evaluate((el) => {
      const cs = getComputedStyle(el)
      return { background: cs.backgroundColor, opacity: cs.opacity, color: cs.color }
    })
    // AC-75: the plate is solid black with NO element-level transparency…
    expect(styles.background).toBe('rgb(0, 0, 0)')
    expect(styles.opacity).toBe('1')
    // …while the dimming-with-distance lives on the text color alpha (white, α in [0.5, 1)).
    const alpha = Number(/^rgba\(255, 255, 255, (0\.\d+)\)$/.exec(styles.color)?.[1])
    expect(alpha).toBeGreaterThanOrEqual(0.5)
    expect(alpha).toBeLessThan(1)

    // The current line's plate is the same solid black (it stays distinct by size/weight).
    const curBg = await page.getByText(LINE1).evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(curBg).toBe('rgb(0, 0, 0)')
  })

  test('clicking a line seeks the player to that line’s moment (7.4)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // Click the second line (cue start 2000ms) → seek to ~2s.
    await page.getByText(LINE2).click()
    await expect
      .poll(() => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime))
      .toBeGreaterThanOrEqual(1.9)
  })

  test('the white control-bar pill offers whole-line controls while the strip is live (7.5)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // The pill is Teleported into the control bar (no capture popup is open, so these
    // buttons are the pill's own whole-line controls — Back to now / Play again / Loop).
    await expect(page.getByRole('button', { name: 'Back to now' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Loop' })).toBeVisible()
  })

  test('Play again on the pill replays the current line from its start (7.5)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // Mid-way through line 1 (cue start 0ms); Play again seeks back to that line's start.
    await setClock(page, 1.0)
    await page.getByRole('button', { name: 'Play again' }).click()
    await expect
      .poll(() => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime))
      .toBeLessThanOrEqual(0.1)
  })

  test('drag-capturing a phrase from a line opens the card WITHOUT seeking/playing (redesign #3)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // Sit mid-line-1 (cue start 0ms). A drag-select that grabs part of a word can be
    // short enough that the browser still fires a click after it — which used to seek the
    // player to the line start (0s) and RESUME playback the instant the card appeared
    // (the "video starts when the card opens" bug). The capture must NOT seek.
    await setClock(page, 1.0)

    // Real drag across "alpha" on line 1 → a non-empty strip selection → capture.
    const word = page.getByText(LINE1).locator('span', { hasText: 'alpha' }).first()
    const box = await word.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + 2, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width - 2, box!.y + box!.height / 2, { steps: 4 })
    await page.mouse.up()

    // The capture card opened (its Save button is unique to the popup, not the pill).
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
    // …and the clock did NOT jump back to the line start — no stray seek fired.
    const t = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
    expect(t).toBeGreaterThan(0.5)
  })

  test('looping a line holds that line (karaoke on its last word), never jumping to the next (redesign #2)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // On line 1 (cue start 0). Start the whole-line loop for line 1.
    await setClock(page, 0.3)
    await page.getByRole('button', { name: 'Loop' }).click()

    // Advance the clock PAST line 2's start (2.0s) — the point where, before the fix, the
    // strip jumped to line 2 at the end of the iteration. With the display pinned to the
    // looped line, the strip stays on line 1 and the karaoke rests on its LAST word
    // ("delta"), not a line-2 word ("echo"/"foxtrot").
    await setClock(page, 2.5)
    await expect.poll(() => sandWordText(page)).toBe('delta')
  })

  test('Play again replays the line then PAUSES at its end — the user resumes (redesign #2)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    const paused = () => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).paused)

    // On line 1 (cue 0 → 2.0). Play again replays it from the start (seek to 0 → plays).
    await setClock(page, 0.3)
    await page.getByRole('button', { name: 'Play again' }).click()
    await expect.poll(paused).toBe(false)

    // Advance the clock to the line's end — the replay stops there, leaving the video
    // PAUSED (a single play-through, not a loop). It must not resume on its own.
    await setClock(page, 1.95)
    await expect.poll(paused).toBe(true)
    await page.waitForTimeout(300)
    expect(await paused()).toBe(true)
  })

  test('looping a SUB-phrase stops at the phrase end, not the line/next line (redesign phrase loop)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    const paused = () => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).paused)

    // Drag-select "alpha bravo" — a SUBSET of line 1 ("alpha bravo charlie delta"). Its
    // spoken end is where "charlie" begins (0.6s), well before the line's end / line 2.
    await setClock(page, 0.3)
    const alpha = page.getByText(LINE1).locator('span', { hasText: 'alpha' }).first()
    const bravo = page.getByText(LINE1).locator('span', { hasText: 'bravo' }).first()
    const a = await alpha.boundingBox()
    const b = await bravo.boundingBox()
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    await page.mouse.move(a!.x + 2, a!.y + a!.height / 2)
    await page.mouse.down()
    await page.mouse.move(b!.x + b!.width - 2, b!.y + b!.height / 2, { steps: 6 })
    await page.mouse.up()

    // The capture card opened; loop the captured sub-phrase.
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
    await page.getByRole('button', { name: 'Loop' }).click()

    // Move the clock just PAST the sub-phrase end (0.6s) but still inside line 1. The loop
    // must have already paused there — with the old cue-boundary end it would still be
    // playing until line 2 (2.0s), so this pins the fix to the phrase, not the line.
    await setClock(page, 0.7)
    await expect.poll(paused).toBe(true)
  })

  test('a selection spanning two lines keeps the boundary space and clears after capture', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // Line 1 is live (cue 0); line 2 ("echo …") is the next line. Drag from "delta" (end
    // of line 1) down into "echo" (start of line 2) → a two-line selection.
    await setClock(page, 0.3)
    const delta = page.getByText(LINE1).locator('span', { hasText: 'delta' }).first()
    const line2 = page.getByText(LINE2)
    const d = await delta.boundingBox()
    const l2 = await line2.boundingBox()
    expect(d).not.toBeNull()
    expect(l2).not.toBeNull()
    await page.mouse.move(d!.x + 2, d!.y + d!.height / 2)
    await page.mouse.down()
    await page.mouse.move(l2!.x + 12, l2!.y + l2!.height / 2, { steps: 6 })
    await page.mouse.up()

    // The captured phrase keeps the space at the line boundary ("delta echo", NOT
    // "deltaecho") — the card shows exactly that text.
    await expect(page.getByText('delta echo', { exact: false })).toBeVisible()
    await expect(page.getByText('deltaecho')).toHaveCount(0)

    // And the native selection is cleared, so a later click (Play again) can't re-read a
    // stale/drifted selection and re-capture the wrong line.
    const selectionEmpty = await page.evaluate(() => {
      const host = document.querySelector('[data-sayagain-strip]') as HTMLElement | null
      const root = host?.shadowRoot as (ShadowRoot & { getSelection?: () => Selection | null }) | undefined
      const sel = root?.getSelection ? root.getSelection() : window.getSelection()
      return !sel || sel.rangeCount === 0 || sel.isCollapsed
    })
    expect(selectionEmpty).toBe(true)
  })

  test('a drag-selection shows the custom soft-blue rounded highlight plaque', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    await setClock(page, 0.3)
    const alpha = page.getByText(LINE1).locator('span', { hasText: 'alpha' }).first()
    const bravo = page.getByText(LINE1).locator('span', { hasText: 'bravo' }).first()
    const a = await alpha.boundingBox()
    const b = await bravo.boundingBox()
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()

    // Hold a drag across "alpha bravo" — the custom highlight (soft-blue plaques drawn by
    // useSelectionOverlay, NOT the native ::selection) appears while the selection is live.
    await page.mouse.move(a!.x + 2, a!.y + a!.height / 2)
    await page.mouse.down()
    await page.mouse.move(b!.x + b!.width - 2, b!.y + b!.height / 2, { steps: 6 })

    const softBluePlaques = () =>
      page.evaluate(() => {
        const host = document.querySelector('[data-sayagain-strip]') as HTMLElement | null
        const root = host?.shadowRoot
        if (!root) return 0
        return Array.from(root.querySelectorAll('div')).filter((d) =>
          (d.style.background || '').includes('126, 178, 255'),
        ).length
      })
    await expect.poll(softBluePlaques).toBeGreaterThan(0)

    await page.mouse.up()
  })

  test('while selecting on a wide player, an overshoot past the pill stays on the strip (pointer, not video)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)
    await setClock(page, 0.3)
    // Wide player: the current-line pill is a small island with lots of empty video beside
    // it, so a selection drag easily overshoots the visible text.
    await page.evaluate(() => {
      ;(document.getElementById('movie_player') as HTMLElement).style.width = '1400px'
    })
    await page.waitForTimeout(200)

    const alpha = await page.getByText(LINE1).locator('span', { hasText: 'alpha' }).first().boundingBox()
    const delta = await page.getByText(LINE1).locator('span', { hasText: 'delta' }).first().boundingBox()
    const cy = alpha!.y + alpha!.height / 2

    // Start a real selection drag on the current line…
    await page.mouse.move(alpha!.x + 4, cy)
    await page.mouse.down()
    await page.mouse.move(delta!.x + delta!.width, cy, { steps: 6 })

    // …then, while it's live, a point WELL PAST the pill (100px into the empty video area)
    // must land on the strip (pointer-active during a selection), NOT the video — which
    // mid-drag would flip the cursor to a text caret and drop the selection.
    const overshootX = delta!.x + delta!.width + 100
    const probe = await page.evaluate(
      ({ x, y }) => {
        const host = document.querySelector('[data-sayagain-strip]') as HTMLElement
        const el = host.shadowRoot!.elementFromPoint(x, y) as HTMLElement | null
        const cs = el ? getComputedStyle(el) : null
        return {
          zonePE: (host.shadowRoot!.querySelector('[class*="subzone"]') as HTMLElement)?.style.pointerEvents,
          onVideo: !!el && el.className.includes('html5-video-player'),
          cursor: cs?.cursor,
        }
      },
      { x: overshootX, y: cy },
    )
    await page.mouse.up()

    expect(probe.zonePE).toBe('auto') // strip band held pointer-active during the selection
    expect(probe.onVideo).toBe(false) // the overshoot did not fall through to the video
    expect(probe.cursor).toBe('pointer') // …and shows the pointer, not a text caret
  })

  test('while the strip is live, the hidden native caption line is click-through (no caret over the strip)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY) // strip active → native captions hidden
    await expect(strip(page)).toHaveCount(1)

    // The native caption windows carry cursor:text and stay hit-testable at opacity 0, so
    // in fullscreen (where YouTube lays them over our strip) they'd intercept the pointer
    // and show a text caret on our selectable line. Hiding them must ALSO make them
    // click-through so the pointer reaches our strip beneath.
    const pe = await page.evaluate(
      () => getComputedStyle(document.querySelector('.caption-window') as HTMLElement).pointerEvents,
    )
    expect(pe).toBe('none')
  })

  test('saving from the capture card keeps it open and turns Save into a green check (redesign)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)
    await setClock(page, 0.3)

    // Drag-capture a phrase → the capture card opens.
    const alpha = await page.getByText(LINE1).locator('span', { hasText: 'alpha' }).first().boundingBox()
    const bravo = await page.getByText(LINE1).locator('span', { hasText: 'bravo' }).first().boundingBox()
    await page.mouse.move(alpha!.x + 2, alpha!.y + alpha!.height / 2)
    await page.mouse.down()
    await page.mouse.move(bravo!.x + bravo!.width - 2, bravo!.y + bravo!.height / 2, { steps: 6 })
    await page.mouse.up()

    const card = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(card).toBeVisible()
    await page.getByRole('button', { name: 'Save' }).click()

    // The card STAYS open and the Save button becomes the green "Saved" check (redesign
    // fix — no auto-close), so the user can still Play again / Loop.
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible()
    await expect(card).toBeVisible()
  })

  test('only the text (+ the gap right above/below it) captures — the band beside the text falls through', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)
    await setClock(page, 0.3)
    // Wide player → clear empty band left/right of the centred text.
    await page.evaluate(() => {
      ;(document.getElementById('movie_player') as HTMLElement).style.width = '1400px'
    })
    await page.waitForTimeout(200)

    const line = await page.getByText(LINE1).boundingBox()
    // A strip text hit = the line span OR one of its karaoke word spans.
    const isStripText = (x: number, y: number) =>
      page.evaluate(
        ({ x, y }) => {
          const host = document.querySelector('[data-sayagain-strip]') as HTMLElement
          const el = host.shadowRoot!.elementFromPoint(x, y) as HTMLElement | null
          const cls = el && typeof el.className === 'string' ? el.className : ''
          return cls.includes('_line_') || cls.includes('_kw_')
        },
        { x, y },
      )
    const cy = line!.y + line!.height / 2
    // ON the text → the strip captures.
    expect(await isStripText(line!.x + line!.width / 2, cy)).toBe(true)
    // Far to the RIGHT of the text (empty band) → NOT the strip; it falls through to the video.
    expect(await isStripText(line!.x + line!.width + 200, cy)).toBe(false)
  })

  test('whole-block (line-level) captions: no karaoke pill, and the capture card offers only Save', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, BLOCK_BODY)
    await expect(strip(page)).toHaveCount(1)
    await expect(page.getByText(BLOCK_LINE1)).toBeVisible()

    // Sit inside block 1. It's line-level (words share one start time), so there is NO
    // warm-sand karaoke pill — the whole block is drawn plainly.
    await setClock(page, 0.5)
    await page.waitForTimeout(200)
    expect(await sandWordText(page)).toBeNull()

    // Drag-capture part of the block → the card offers ONLY Save (no per-word timing means
    // Play again / Loop aren't meaningful, so they're hidden).
    const box = await page.getByText(BLOCK_LINE1).boundingBox()
    await page.mouse.move(box!.x + 10, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height / 2, { steps: 6 })
    await page.mouse.up()

    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Play again' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Loop' })).toHaveCount(0)
  })

  test('the caption band is click-through except on the text lines (finding #1)', async ({ openWatch, context }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await postStripTranscript(page, ASR_BODY)
    await expect(strip(page)).toHaveCount(1)

    // The subzone band is pointer-events:none (clicks fall through to the video); only
    // the .line text captures — so the video's click-to-pause/dblclick keep working.
    const bandPE = await page.evaluate(() => {
      const host = document.querySelector('[data-sayagain-strip]') as HTMLElement
      const zone = host?.shadowRoot?.querySelector('[class*="subzone"]')
      return zone ? getComputedStyle(zone).pointerEvents : 'missing'
    })
    expect(bandPE).toBe('none')
  })
})

// The text of the word currently wearing the warm-sand karaoke pill, or null if none.
function sandWordText(page: Page): Promise<string | null> {
  return page.evaluate((sand) => {
    const host = document.querySelector('[data-sayagain-strip]') as HTMLElement | null
    const root = host?.shadowRoot
    if (!root) return null
    for (const el of Array.from(root.querySelectorAll('span'))) {
      if (getComputedStyle(el).backgroundColor === sand) return (el.textContent ?? '').trim()
    }
    return null
  }, SAND)
}
