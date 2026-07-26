// The LIVE harness: the real built extension, in a real Chromium, against the real
// youtube.com. Everything reusable lives here; the individual checks live in `checks/`.
//
// This is the deliberate opposite of the main e2e harness next door. That one serves
// local page snapshots and a fake backend so it can be deterministic and run on every
// change; the price is that it has no YouTube router, no embedded player and no ads —
// so a whole class of behaviour is invisible to it (DD-11's canary gap, DW-58).
// This harness pays the opposite price: it is slow, needs the network, and YouTube can
// change under it. Run it by hand when touching navigation, seeking or the review player.
//
// The four traps below each produce a WRONG RESULT rather than an error, which is why
// they are handled here once instead of in every check.
import { chromium } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const EXTENSION_PATH = path.resolve(HERE, '../../.output/chrome-mv3')
// A STABLE profile: cookies (and therefore the consent answer) survive between runs, so
// only the first run ever has to fight the lightbox.
const PROFILE_PATH = path.resolve(HERE, '../../.output/live-profile')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Launch a real Chromium with the production build loaded.
 *
 * `--mute-audio` is not optional. These runs are headed by design (you want to watch
 * them), they play real YouTube videos, and without it the machine's speakers get it.
 */
export async function launch({ headed = true } = {}) {
  if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
    throw new Error(
      `No extension build at ${EXTENSION_PATH}.\n` +
        'Build it first: `pnpm --filter @say-again/extension build`\n' +
        '(the PRODUCTION build — the `--mode e2e` build points at the fake backend on :3100).',
    )
  }
  fs.mkdirSync(PROFILE_PATH, { recursive: true })

  const ctx = await chromium.launchPersistentContext(PROFILE_PATH, {
    // `channel: 'chromium'` is what lets an extension load at all (same reason as the
    // snapshot harness). Headed by default: the whole point is to watch it happen.
    channel: 'chromium',
    headless: !headed,
    viewport: null,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1400,900',
    ],
  })

  // TRAP 1 — the consent lightbox swallows every click on a fresh profile. Answering it
  // by hand is possible but miserable (its real <button> hides in nested shadow roots and
  // Polymer ignores a programmatic .click()), so the cheap move is to arrive already
  // answered. dismissConsent() below is the fallback for when this stops working.
  await ctx.addCookies([
    { name: 'SOCS', value: 'CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg', domain: '.youtube.com', path: '/' },
    { name: 'CONSENT', value: 'YES+cb', domain: '.youtube.com', path: '/' },
  ])

  const serviceWorker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
  return { ctx, serviceWorker, extensionId: serviceWorker.url().split('/')[2] }
}

/**
 * A page carrying the position probe. The probe samples the player four times a second
 * and records any jump larger than a few seconds as a SEEK — which is how a check can
 * tell "the extension placed the position" from "the video simply played on", after the
 * fact and without racing it.
 */
export async function newProbedPage(ctx) {
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    if (window.__saLive) return
    window.__saLive = { t0: Date.now(), seeks: [], last: null }
    let prev = null
    setInterval(() => {
      const v = document.querySelector('#movie_player video') || document.querySelector('video')
      if (!v || v.readyState < 1) return
      const s = {
        ms: Date.now() - window.__saLive.t0,
        time: +v.currentTime.toFixed(2),
        paused: v.paused,
        vid: new URL(location.href).searchParams.get('v'),
      }
      // Only compare within one video: the jump you see when the router swaps media is
      // not a seek, and counting it as one is the easiest way to fake a passing check.
      if (prev && prev.vid === s.vid && Math.abs(s.time - prev.time) > 3) {
        window.__saLive.seeks.push({ from: prev.time, to: s.time, ms: s.ms })
      }
      prev = s
      window.__saLive.last = s
    }, 250)
  })
  return page
}

export const probe = (page) =>
  page.evaluate(() => ({ seeks: window.__saLive?.seeks ?? [], last: window.__saLive?.last ?? null }))
export const clearSeeks = (page) => page.evaluate(() => { if (window.__saLive) window.__saLive.seeks = [] })
export const currentVideoId = (page) => page.evaluate(() => new URL(location.href).searchParams.get('v'))
export const adShowing = (page) =>
  page.evaluate(() => !!document.querySelector('.ad-showing, .ytp-ad-player-overlay'))

/**
 * Wipe extension storage and seed it.
 *
 * TRAP 2 — storage PERSISTS across checks in one run (the profile is stable, and the
 * panel's open/closed state and the deck-replay latch are both persisted). A second check
 * that blindly clicks "Cards" would therefore CLOSE an already-open panel. Always reseed.
 */
export async function reseed(serviceWorker, { cards = [], settings } = {}) {
  await serviceWorker.evaluate(async (data) => {
    await chrome.storage.local.clear()
    await chrome.storage.local.set(data)
  }, {
    cards,
    cards$: { v: 3 },
    settings: settings ?? { hover_to_pause: false, native_language: 'ru' },
    settings$: { v: 2 },
  })
}

/** A saved card pointing at a real video — the shape `buildCard` produces. */
export function liveCard({ videoId, timestamp, phrase, translation = null, phraseEnd = null }) {
  const created = new Date(Date.UTC(2026, 0, 1)).toISOString()
  return {
    id: `live-${videoId}-${timestamp}`,
    phrase_text: phrase,
    platform: 'youtube',
    video_id: videoId,
    video_title: 'Live check target',
    video_url: `https://www.youtube.com/watch?v=${videoId}`,
    timestamp_seconds: timestamp,
    created_at: created,
    translation,
    translation_status: translation ? 'done' : 'pending',
    translation_lang: translation ? 'ru' : null,
    srs_due_at: created,
    srs_interval_days: 0,
    srs_ease: 2.5,
    srs_reps: 0,
    srs_reviewed_at: null,
    phrase_end_seconds: phraseEnd,
  }
}

/**
 * Open a watch page and wait for our UI.
 *
 * TRAP 3 — `say-again-ui` is a zero-box shadow-root host, so it is never "visible" and the
 * default (visible) wait times out forever on a page where everything is actually fine.
 */
export async function openWatch(page, videoId) {
  await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded' })
  await dismissConsent(page)
  await page.waitForSelector('say-again-ui', { state: 'attached', timeout: 60_000 })
  await sleep(4000) // let YouTube settle before touching anything
}

/**
 * Fallback for when the consent cookies stop working. The button is a real <button>, but
 * it lives inside nested shadow roots and its accessible name comes from `aria-label`
 * ("Reject the use of cookies…"), not the visible "Reject all" — and a programmatic
 * `element.click()` does nothing at all, because Polymer does not act on it. Only a real
 * Playwright mouse click dismisses the box.
 */
export async function dismissConsent(page) {
  const lightbox = page.locator('ytd-consent-bump-v2-lightbox')
  const button = page
    .locator('button[aria-label*="Reject the use of cookies"], button[aria-label*="Accept the use of cookies"]')
    .first()
  for (let i = 0; i < 6; i++) {
    if (!(await lightbox.count())) return
    if (await button.count()) {
      await button.click({ timeout: 8000, force: true }).catch(() => {})
      await sleep(2500)
      if (!(await lightbox.count())) return
    }
    await sleep(1500)
  }
  throw new Error('YouTube consent dialog would not dismiss — the cookie values in harness.mjs have probably expired')
}

/** Open the cards panel if it is not already open, then play the given card. */
export async function playCardFromDeck(page, phrase) {
  const card = page.getByText(phrase).first()
  if (!(await card.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Cards' }).click()
    await card.waitFor({ state: 'visible', timeout: 15_000 })
  }
  await card.click()
}

/**
 * Ask YouTube's own router to navigate, the way the extension does (DD-23).
 *
 * TRAP 4 — a check for anything that lives in ONE document (a stale timer in the content
 * script, for instance) MUST navigate this way. `page.goto` replaces the document and
 * takes the thing under test with it, so the check measures an empty room and passes.
 */
export async function navigateInPage(page, videoId, { confirmMs = 12_000 } = {}) {
  await dispatchNavigate(page, videoId)
  // CONFIRM it took. The router silently ignores the event when it is already busy with
  // another navigation, and a check whose premise quietly did not happen still reports a
  // cheerful PASS — which is exactly how a live check lies to you. Retry, then give up
  // loudly so the caller can return INCONCLUSIVE rather than a false green.
  const deadline = Date.now() + confirmMs
  let retried = false
  while (Date.now() < deadline) {
    await sleep(500)
    if ((await currentVideoId(page)) === videoId) return true
    if (!retried && Date.now() > deadline - confirmMs / 2) {
      retried = true
      await dispatchNavigate(page, videoId)
    }
  }
  return false
}

async function dispatchNavigate(page, videoId) {
  await page.evaluate((id) => {
    document.querySelector('ytd-app').dispatchEvent(
      new CustomEvent('yt-navigate', {
        detail: {
          endpoint: {
            commandMetadata: { webCommandMetadata: { url: `/watch?v=${id}`, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
            watchEndpoint: { videoId: id },
          },
        },
        bubbles: true,
        composed: true,
      }),
    )
  }, videoId)
}

/**
 * Wait for the player to be placed at `target` on `videoId`, reporting progress.
 *
 * TRAP 5 — real ads dwarf every timeout you would think reasonable. A measured pre-roll
 * ran 75 SECONDS before a deck jump could land, and the landing logic waits ads out by
 * design (up to five minutes). A window shorter than that reads a perfectly healthy
 * landing as a failure, which is worse than not testing at all. Hence the default, and
 * hence `stillAdvertising` in the result: a check should report INCONCLUSIVE, not FAIL,
 * when the window simply ran out while an ad was on screen.
 */
export async function waitForLanding(page, { videoId, target, seconds = 240, log = () => {} }) {
  for (let i = 0; i < seconds; i++) {
    await sleep(1000)
    const p = await probe(page)
    if (i % 15 === 14) log(`      ${i + 1}s — time=${p.last?.time ?? '?'}s paused=${p.last?.paused} ad=${await adShowing(page)}`)
    const hit = p.seeks.find((s) => Math.abs(s.to - target) < 8)
    if (hit && (await currentVideoId(page)) === videoId) {
      await sleep(2500) // let the post-landing hold settle before reading it
      return { landed: true, seek: hit, ...(await probe(page)) }
    }
  }
  return { landed: false, stillAdvertising: await adShowing(page), ...(await probe(page)) }
}

export { EXTENSION_PATH, PROFILE_PATH }
