import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

// DW-71 — "No subtitles here" was shown to people whose video has plenty of subtitles.
//
// The unit tests pin the DECISION (lib/player-ui/strip-visibility, the transcript
// store). What only a real browser can prove is the WIRE those decisions ride on: the
// MAIN-world sniffer reading `ytInitialPlayerResponse` at document_start, answering over
// the same postMessage channel the transcript uses, the isolated side filing it under
// the right videoId, and the placeholder actually mounting in the strip's own caption-
// layer host. Every one of those links fails SILENTLY — the visible result is just the
// old sentence — so they are asserted end to end here.
//
// Three fixtures, differing only in what the page says about its own captions. None of
// them ever posts a timedtext body, so `captured` stays false throughout:
//   youtube-watch-player-hascaptions — declares caption tracks        → shimmer
//   youtube-watch-player-nosubs      — declares a POSITIVE zero       → the plain notice
//   youtube-watch-player-unknown-captions — declares nothing at all → shimmer, then the
//     notice on exhaustion. Unknown deliberately does not count as "no captions"
//     (Lev, 2026-07-29): a needless shimmer costs seconds, a needless accusation costs
//     the truth.
//
// TIMING, and why the suppression tests move fast: the hascaptions fixture's player
// exposes no caption API, so the sniffer burns its ~6 s of tries and then reports that
// it has stopped — after which nothing shimmers again for that mount, by design. The two
// suppression tests therefore act within a second or two of mount; the ad one parks the
// sniffer on its separate 120 s ad budget first, which removes the race entirely.
//
// The shimmer also does not appear for the first SKELETON_DELAY_MS (400 ms) of a wait —
// real transcripts usually land inside that window, and a placeholder that came and went
// on every video read as a glitch. So every `expect.poll(...).toBe(1)` below is expected
// to take a beat rather than to pass on its first sample, and the delay eats into the
// ~6 s exhaustion budget the suppression tests race against. The delay itself is pinned
// in lib/player-ui/strip-visibility.test.ts, on a fake clock: asserting a 400 ms gap in a
// live browser would measure the harness, not the product.

const NOTICE = 'No subtitles here'
const FIXTURE = 'youtube-watch-player-hascaptions'

// The placeholder is found by its marker attribute inside the strip host's open shadow
// root — never by class name, which is content-hashed and rots with the stylesheet.
const skeletonCount = (page: Page) =>
  page.evaluate(
    () =>
      document
        .querySelector('[data-sayagain-strip]')
        ?.shadowRoot?.querySelectorAll('[data-sayagain-skeleton]').length ?? 0,
  )

async function waitForApp(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

const setAd = (page: Page, showing: boolean) =>
  page.evaluate((on) => {
    const player = document.getElementById('movie_player')
    if (on) player?.classList.add('ad-showing')
    else player?.classList.remove('ad-showing')
  }, showing)

test.describe('subtitle skeleton (DW-71)', () => {
  test('a captioned video whose transcript has not arrived shimmers instead of blaming the viewer', async ({
    openWatch,
  }) => {
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    // The placeholder lives in the SAME caption-layer host as the real strip — that is
    // what earns it the strip's placement rules (under YouTube's chrome, riding the
    // player into fullscreen) instead of a second, hand-positioned overlay.
    await expect.poll(() => skeletonCount(page)).toBe(1)

    // And the sentence that started all this is NOT on screen while we are still trying.
    await expect(page.getByText(NOTICE)).toHaveCount(0)
  })

  test('once the attempts are exhausted the shimmer gives way to the plain notice', async ({
    openWatch,
  }) => {
    // An endless shimmer would be its own lie. This fixture's player exposes no caption
    // API, so the sniffer runs out of tries, says so, and the honest notice takes over.
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await expect.poll(() => skeletonCount(page)).toBe(1)

    await expect(page.getByText(NOTICE).first()).toBeVisible({ timeout: 20000 })
    expect(await skeletonCount(page)).toBe(0)
  })

  test('a video that genuinely has no caption tracks never shimmers — it gets the notice', async ({
    openWatch,
  }) => {
    // `-nosubs` carries a real `ytInitialPlayerResponse` with no `captions` key: a
    // POSITIVE zero, the only answer that lets the notice through at its settle delay
    // rather than at exhaustion.
    const page = await openWatch('youtube-watch-player-nosubs')
    await waitForApp(page)

    await expect(page.getByText(NOTICE).first()).toBeVisible({ timeout: 12000 })
    expect(await skeletonCount(page)).toBe(0)
  })

  test('a page whose caption list we cannot read shimmers rather than accusing (unknown ≠ none)', async ({
    openWatch,
  }) => {
    // The asymmetry Lev decided on 2026-07-29. This fixture carries NO
    // `ytInitialPlayerResponse` at all, so the sniffer polls and never answers and the
    // count stays unknown. Being wrong in this direction costs a few seconds of shimmer
    // before the honest notice arrives on exhaustion; being wrong the other way tells
    // someone whose video HAS captions that it has none — the whole point of DW-71.
    const page = await openWatch('youtube-watch-player-unknown-captions')
    await waitForApp(page)

    await expect.poll(() => skeletonCount(page)).toBe(1)
    await expect(page.getByText(NOTICE)).toHaveCount(0)

    // …and it still reaches the truth instead of shimmering forever.
    await expect(page.getByText(NOTICE).first()).toBeVisible({ timeout: 20000 })
    expect(await skeletonCount(page)).toBe(0)
  })

  test('an ad takes the shimmer off screen, exactly as it takes the strip off screen', async ({
    openWatch,
  }) => {
    const page = await openWatch(FIXTURE)
    // Stamp the ad BEFORE waiting on the app: YouTube marks an ad on the player root, and
    // with the flag up from the start the sniffer's auto-enable parks on its 120 s ad
    // budget instead of burning its 6 s of tries — so this test cannot race exhaustion.
    await setAd(page, true)
    await waitForApp(page)

    // During an ad the on-screen video is the ad's; a placeholder for the CONTENT's
    // subtitles has no business over it.
    await expect.poll(() => skeletonCount(page)).toBe(0)

    // …and it appears the moment the ad ends, just as the real strip resumes.
    await setAd(page, false)
    await expect.poll(() => skeletonCount(page)).toBe(1)

    // A mid-roll takes it away again.
    await setAd(page, true)
    await expect.poll(() => skeletonCount(page)).toBe(0)
  })

  test('turning subtitles off with YouTube’s own button takes the shimmer away too', async ({
    openWatch,
  }) => {
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await expect.poll(() => skeletonCount(page)).toBe(1)

    // The strip honours the native CC toggle; so must its placeholder, or "turn subtitles
    // off" would visibly fail to turn something off.
    await page.evaluate(() => {
      const btn = document.createElement('button')
      btn.className = 'ytp-subtitles-button'
      btn.setAttribute('aria-pressed', 'false')
      document.getElementById('movie_player')?.appendChild(btn)
    })
    await expect.poll(() => skeletonCount(page)).toBe(0)
  })
})
