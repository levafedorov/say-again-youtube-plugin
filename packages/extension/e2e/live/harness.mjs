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
// The seven traps below each produce a WRONG RESULT rather than an error, which is why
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
 *
 * TRAP 6 — an ADMITTEDLY automated browser gets EMPTY subtitles from YouTube. This is the
 * single most expensive thing in this folder to have learnt, so it is spelled out: with
 * Playwright's defaults, `/api/timedtext` is requested normally and answers **200 OK with a
 * zero-byte body** (`content-type: text/html`, no JSON), for every caption track, on every
 * video. Nothing errors. The player shows no native captions, our sniffer captures nothing,
 * and the strip stays empty — the exact picture of a broken extension, produced by a
 * perfectly healthy one. The discriminator is the automation fingerprint: dropping
 * `--enable-automation` and adding `--disable-blink-features=AutomationControlled` (which
 * together make `navigator.webdriver` false) turns the same request into a 32 KB json3 body
 * on the very next run. Do not remove these two lines to "clean up the launch args".
 */
export async function launch({ headed = true } = {}) {
  if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
    throw new Error(
      `No extension build at ${EXTENSION_PATH}.\n` +
        'Build it first: `pnpm --filter @say-again/extension build`\n' +
        '(the PRODUCTION build — the `--mode e2e` build points at a fake backend, on a port\n' +
        ' derived from this worktree rather than a fixed :3100 since DD-37).',
    )
  }
  fs.mkdirSync(PROFILE_PATH, { recursive: true })

  const ctx = await chromium.launchPersistentContext(PROFILE_PATH, {
    // `channel: 'chromium'` is what lets an extension load at all (same reason as the
    // snapshot harness). Headed by default: the whole point is to watch it happen.
    channel: 'chromium',
    headless: !headed,
    viewport: null,
    // See TRAP 6 above: without this YouTube serves empty caption bodies.
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1400,900',
      '--disable-blink-features=AutomationControlled', // TRAP 6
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

// --- The capture path: sniffer → transcript → strip -----------------------------
// Everything below exists for `checks/capture.mjs`, the only check that exercises the
// MAIN-world sniffer (DW-70). It is deliberately paranoid: every step of that path can
// fail by producing NOTHING rather than an error, so each has its own readable probe.

/**
 * Is the MAIN-world sniffer actually installed in this document?
 *
 * The cheapest possible proof that a `world: 'MAIN'` content script reached the page: the
 * sniffer replaces `window.fetch` and `XMLHttpRequest.prototype.open`, so a native-code
 * `toString()` means it never ran. Worth having as its own probe because "the strip is
 * empty" looks identical whether the script is missing or merely had nothing to capture.
 */
export const snifferInstalled = (page) =>
  page.evaluate(
    () =>
      !window.fetch.toString().includes('[native code]') &&
      !XMLHttpRequest.prototype.open.toString().includes('[native code]'),
  )

/**
 * Start playback and prove it. A PAUSED video renders no captions at all — neither
 * YouTube's nor ours — so a check that judges the strip without this measures nothing and
 * reports a confident FAIL. Returns `{ playing, from, to }`; `playing` is only true when
 * `currentTime` actually MOVED, not merely when `play()` resolved.
 */
export async function forcePlay(page, { settleMs = 3000 } = {}) {
  await page.evaluate(() => {
    const v = document.querySelector('#movie_player video') || document.querySelector('video')
    v?.play?.().catch(() => {})
  })
  const read = () => page.evaluate(() => document.querySelector('#movie_player video')?.currentTime ?? null)
  const from = await read()
  await sleep(settleMs)
  const to = await read()
  return { playing: from !== null && to !== null && to > from, from, to }
}

/**
 * Ground truth for "did our strip actually draw?".
 *
 * Read from the HOST'S SHADOW ROOT, never from class names. The host `[data-sayagain-strip]`
 * is created unconditionally by useCaptionLayerHost, so its mere presence proves nothing;
 * and matching on class names is worse than useless — an earlier attempt matched YouTube's
 * own "line-clamp" classes and cheerfully reported a strip that was not on screen. Inside
 * the shadow the mount div holds Vue's `<!---->` placeholder while the strip is inactive and
 * the real reel once `store.captured` is true, so the placeholder is the exact dividing line.
 *
 * Since DW-71 the SAME mount also carries the shimmering skeleton, so the html at rest is no
 * longer a single placeholder (two Teleports → `<!----><!---->`, and bar markup while the
 * skeleton shimmers). `text.length > 0` is what keeps this honest: the skeleton is
 * deliberately textless, so only a real transcript can ever report `drawn`.
 */
export const readStrip = (page) =>
  page.evaluate(() => {
    const host = document.querySelector('[data-sayagain-strip]')
    if (!host) return { host: false, shadow: false, drawn: false, text: '', html: '' }
    const sr = host.shadowRoot
    // <style> first, then the mount div the strip is Teleported into.
    const mount = sr?.lastElementChild ?? null
    if (!mount) return { host: true, shadow: !!sr, drawn: false, text: '', html: '' }
    const html = mount.innerHTML
    const text = (mount.textContent ?? '').replace(/\s+/g, ' ').trim()
    return {
      host: true,
      shadow: true,
      // `<!---->` is Vue's placeholder for the v-if that gates the whole strip.
      drawn: html !== '' && html !== '<!---->' && text.length > 0,
      text: text.slice(0, 160),
      html: html.slice(0, 80),
    }
  })

// --- The caption layer, as three DISTINCT states ---------------------------------
// Everything below exists for `checks/strip-persists.mjs`. `readStrip` above answers one
// question — "is there real text?" — which is all the capture checks need. The blank-strip
// defect needs a sharper instrument, because its whole shape is ONE STATE BEING MISTAKEN
// FOR ANOTHER: the DW-71 skeleton is Teleported into the SAME host as the reel
// (RollingSubtitles.vue:61-65), so "our host is there" and even "our host has children" are
// both true while the viewer stares at two empty bars. A check built on either would pass
// on the broken build, which is worse than no check at all.

/**
 * ONE atomic snapshot of the caption layer: which of the three states is on screen, plus
 * the playback facts needed to judge it.
 *
 * `state` is exactly the trichotomy the defect turns on:
 *   'strip'    — the real reel: line <span>s carrying text, no skeleton node
 *   'skeleton' — the DW-71 placeholder: `[data-sayagain-skeleton]` is present
 *   'none'     — neither; the caption line is YouTube's alone (correct during an ad,
 *                a suspected failure while the video plays on)
 *
 * HOW THE TWO ARE TOLD APART. The skeleton carries `data-sayagain-skeleton`, an attribute
 * put there as a test hook precisely because the CSS-module class names are content-hashed
 * (SubtitleSkeleton.vue:25-28) — never match on a class here, the same rule that already
 * burned this folder once. The reel has no marker of its own, so it is found structurally,
 * as `stripLineBox` finds it: one `<span>` per cue as a direct child of a `<div>`. Text is
 * the independent cross-check — the skeleton is three empty divs and is `aria-hidden`, so
 * it can never produce text, and the reel renders EVERY cue of the transcript (not just the
 * live one, RollingSubtitles.vue:377), so a live strip can never be textless.
 *
 * WHY ONE `evaluate` AND NOT THREE. The ad flag has to be read in the SAME turn as the
 * strip. Read them separately and a mid-roll that ends in between makes a legitimately
 * suppressed strip look like a defect: sample says 'none', the follow-up ad probe says
 * "no ad", and the check reports a failure that never happened. Same for the video id and
 * the clock — a sample is only judgeable against the playback it was taken during.
 */
export const readCaptionLayer = (page) =>
  page.evaluate(() => {
    const video = document.querySelector('#movie_player video') || document.querySelector('video')
    const base = {
      ad: !!document.querySelector('.ad-showing, .ytp-ad-player-overlay'),
      videoId: new URL(location.href).searchParams.get('v'),
      time: video ? +video.currentTime.toFixed(2) : null,
      paused: video ? video.paused : null,
      duration: video && Number.isFinite(video.duration) ? +video.duration.toFixed(1) : null,
    }
    const host = document.querySelector('[data-sayagain-strip]')
    if (!host?.shadowRoot) return { ...base, state: 'none', why: 'no strip host in the player', skeleton: false, lines: 0, text: '', liveLine: '', html: '' }
    // <style> first, then the mount div both Teleports render into.
    const mount = host.shadowRoot.lastElementChild
    if (!mount) return { ...base, state: 'none', why: 'the host shadow has no mount', skeleton: false, lines: 0, text: '', liveLine: '', html: '' }

    const skeleton = !!mount.querySelector('[data-sayagain-skeleton]')
    const text = (mount.textContent ?? '').replace(/\s+/g, ' ').trim()
    const lines = [...mount.querySelectorAll('span')].filter((s) => s.parentElement?.tagName === 'DIV')
    // The LIVE line is the only one split into per-word karaoke <span>s (ASR). Line-level
    // captions have none, so fall back to the tallest — the live line is drawn larger.
    const live = lines.length
      ? (lines.find((s) => s.querySelector('span')) ??
         lines.reduce((a, b) => (b.getBoundingClientRect().height > a.getBoundingClientRect().height ? b : a)))
      : null

    const state = skeleton ? 'skeleton' : lines.length > 0 && text.length > 0 ? 'strip' : 'none'
    return {
      ...base,
      state,
      skeleton,
      lines: lines.length,
      text: text.slice(0, 160),
      liveLine: (live?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
      html: mount.innerHTML.slice(0, 120),
      why: state === 'none' ? `mount held ${JSON.stringify(mount.innerHTML.slice(0, 80))}` : '',
    }
  })

/**
 * Watch the caption layer for `seconds`, failing the moment it stops being the real strip.
 *
 * Returns `{ held, bad, judged, adSeconds, samples, last }`. `judged` is how many seconds
 * were actually WORTH judging, which is the number a caller must gate its verdict on:
 *
 *   - an AD legitimately blanks the strip (the Option-A floor hands the caption line back
 *     for the whole break), so those samples are skipped, not failed — TRAP 5's lesson in
 *     a different shape. `graceMs` after the last ad sample is skipped too: the strip needs
 *     a beat to come back once the content video resumes, and failing it in that beat would
 *     be the same false red one step later.
 *   - a sample taken after the video CHANGED or ENDED is measuring a different page, so it
 *     is dropped and the watch stops.
 *
 * `seconds` is therefore a budget of JUDGEABLE time, not wall-clock time: while `maxSeconds`
 * allows it, an ad break extends the deadline instead of eating the window. That is what
 * lets one call cover "the strip was up, an ad interrupted, the ad finished" — the exact
 * shape a mid-roll gives — without either failing on the break or quitting before the
 * answer. Leave `maxSeconds` at its default and the window is a plain wall-clock one.
 *
 * If an ad eats so much of the window that too little was judged, the caller must report
 * INCONCLUSIVE — see checks/strip-persists.mjs.
 */
export async function watchStrip(page, { seconds = 45, maxSeconds = seconds, everyMs = 500, graceMs = 4000, log = () => {}, videoId = null } = {}) {
  const samples = []
  const startedAt = Date.now()
  const elapsed = () => +((Date.now() - startedAt) / 1000).toFixed(1)
  const hardDeadline = startedAt + maxSeconds * 1000
  let deadline = Date.now() + seconds * 1000
  let judged = 0
  let adSamples = 0
  let lastAdAt = 0
  let last = null
  while (Date.now() < deadline) {
    const s = await readCaptionLayer(page)
    last = s
    samples.push(s)
    if (videoId && s.videoId !== videoId) return { held: false, ended: 'the video changed under the watch', elapsed: elapsed(), judged: judged * (everyMs / 1000), adSeconds: adSamples * (everyMs / 1000), samples, last: s }
    if (s.ad) {
      adSamples++
      lastAdAt = Date.now()
      // The break does not spend the budget: push the deadline out by this sample, up to
      // the hard ceiling. Without this a mid-roll either ends the window before the strip
      // has had its chance to come back (a false INCONCLUSIVE that hides the real answer)
      // or, worse, lets the ad's own suppressed caption layer stand in for a verdict.
      deadline = Math.min(hardDeadline, deadline + everyMs)
    } else if (Date.now() - lastAdAt < graceMs) {
      deadline = Math.min(hardDeadline, deadline + everyMs) // the post-ad beat, likewise
    } else {
      judged++
      if (s.state !== 'strip') {
        return { held: false, bad: s, elapsed: elapsed(), judged: judged * (everyMs / 1000), adSeconds: adSamples * (everyMs / 1000), samples, last: s }
      }
    }
    if (samples.length % Math.round(10_000 / everyMs) === 0) {
      log(`      ${Math.round((samples.length * everyMs) / 1000)}s — state=${s.state} t=${s.time}s ad=${s.ad} "${s.liveLine.slice(0, 40)}"`)
    }
    await sleep(everyMs)
  }
  return { held: true, elapsed: elapsed(), judged: judged * (everyMs / 1000), adSeconds: adSamples * (everyMs / 1000), samples, last }
}

/**
 * Seek to an absolute time through YouTube's OWN player API — the same call its progress
 * bar ends up making — and CONFIRM it took.
 *
 * The confirmation is not politeness. A seek the player quietly refused (it does, while it
 * is buffering or an ad is loading) leaves the check watching a strip that was never
 * disturbed, and it reports a cheerful PASS about a seek that did not happen. Same trap as
 * `navigateInPage`, same answer: return false and let the caller say INCONCLUSIVE.
 */
export async function seekTo(page, target, { confirmMs = 12_000, adCeilingMs = 180_000 } = {}) {
  const before = (await readCaptionLayer(page)).time
  await page.evaluate((t) => {
    const p = document.querySelector('#movie_player')
    const v = p?.querySelector('video') || document.querySelector('video')
    if (typeof p?.seekTo === 'function') p.seekTo(t, true)
    else if (v) v.currentTime = t
  }, target)
  // A seek that crosses a mid-roll CUE POINT starts an ad break, and during the break the
  // clock belongs to the AD, not to the content. Read naively, that is a seek that "never
  // took" — and reporting it as such would throw away the single most interesting case
  // this helper has, since an ad landing on a viewer who is already reading the strip is
  // exactly the sequence the blank-strip report describes. So while an ad is on screen the
  // deadline moves, and the seek is judged once the content comes back.
  let deadline = Date.now() + confirmMs
  const ceiling = Date.now() + adCeilingMs
  let sawAd = false
  while (Date.now() < deadline) {
    await sleep(400)
    const s = await readCaptionLayer(page)
    if (s.ad) {
      sawAd = true
      deadline = Math.min(ceiling, Date.now() + confirmMs)
      continue
    }
    if (s.time !== null && Math.abs(s.time - target) < 6) return { took: true, sawAd, from: before, to: s.time }
  }
  return { took: false, sawAd, why: sawAd ? 'an ad break outlasted the window' : 'the position never moved', from: before, to: (await readCaptionLayer(page)).time }
}

/**
 * Seek the way a person does: a real mouse click on the progress bar.
 *
 * Worth doing as well as `seekTo` because it is the gesture in the report, and because it
 * goes through YouTube's chrome rather than round our own call — a difference that has
 * mattered before. It needs the controls visible, hence the hover. Returns `{ took: false,
 * why }` rather than throwing when the bar cannot be reached: a check should not go red
 * because YouTube's control bar auto-hid at the wrong moment.
 */
export async function seekByProgressBar(page, fraction) {
  const player = page.locator('#movie_player')
  const bar = page.locator('.ytp-progress-bar').first()
  const before = (await readCaptionLayer(page)).time
  const pbox = await player.boundingBox().catch(() => null)
  if (!pbox) return { took: false, why: 'the player has no box on screen', from: before, to: before }
  await page.mouse.move(pbox.x + pbox.width / 2, pbox.y + pbox.height - 40) // wake the control bar
  await sleep(800)
  const box = await bar.boundingBox().catch(() => null)
  if (!box || box.width < 40) return { took: false, why: 'the progress bar never became clickable', from: before, to: before }
  await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2)
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    await sleep(400)
    const s = await readCaptionLayer(page)
    if (s.time !== null && Math.abs(s.time - before) > 6) return { took: true, from: before, to: s.time }
  }
  return { took: false, why: 'the click landed but the position never moved', from: before, to: (await readCaptionLayer(page)).time }
}

/**
 * Record every `/api/timedtext` response, with the BODY LENGTH as seen on the wire.
 *
 * This is what tells a genuine regression apart from TRAP 6. If the requests never happen,
 * our auto-enable never ran; if they happen and come back EMPTY, YouTube is withholding the
 * captions and no amount of extension code would help — the check must say so rather than
 * blame the product. Call `stop()` when done; `records` fills in as they arrive.
 */
export function watchTimedtext(page) {
  const records = []
  const onResponse = async (res) => {
    if (!res.url().includes('/api/timedtext')) return
    let bytes = null
    try {
      bytes = (await res.body()).length
    } catch {
      /* the document went away before we could read it — leave bytes null */
    }
    const u = new URL(res.url())
    records.push({ status: res.status(), bytes, lang: u.searchParams.get('lang'), kind: u.searchParams.get('kind') })
  }
  page.on('response', onResponse)
  return { records, stop: () => page.off('response', onResponse) }
}

/**
 * Wait for the strip to draw, reporting progress and why it hasn't.
 *
 * Budgeted like waitForLanding (TRAP 5): the strip is deliberately suppressed for the whole
 * of an ad break, and a measured pre-roll ran 75 s, so anything under a few minutes reads a
 * healthy run as a failure.
 */
export async function waitForStrip(page, { seconds = 240, log = () => {} } = {}) {
  for (let i = 0; i < seconds; i++) {
    const s = await readStrip(page)
    if (s.drawn) return { ...s, seconds: i }
    if (i % 15 === 14) {
      const t = await page.evaluate(() => document.querySelector('#movie_player video')?.currentTime ?? null)
      log(`      ${i + 1}s — t=${t?.toFixed?.(1) ?? '?'}s ad=${await adShowing(page)} strip=${JSON.stringify(s.html)}`)
    }
    await sleep(1000)
  }
  return { ...(await readStrip(page)), seconds, stillAdvertising: await adShowing(page) }
}

/**
 * The box of the LIVE line on our strip, for a real mouse drag.
 *
 * Found STRUCTURALLY, not by class name: the CSS-module classes are content-hashed, so
 * `_line_1mm99_3` changes whenever the stylesheet does. The reel renders one `<span>` per
 * line as a direct child of a single `<div>`, and the live line is the only one whose text
 * is split into per-word karaoke `<span>`s (ASR). Line-level captions have no such children,
 * so we fall back to the tallest line — the live one is rendered larger than its neighbours.
 */
export const stripLineBox = (page) =>
  page.evaluate(() => {
    const mount = document.querySelector('[data-sayagain-strip]')?.shadowRoot?.lastElementChild
    if (!mount) return null
    const lines = [...mount.querySelectorAll('span')].filter((s) => s.parentElement?.tagName === 'DIV')
    if (lines.length === 0) return null
    const live =
      lines.find((s) => s.querySelector('span')) ??
      lines.reduce((a, b) => (b.getBoundingClientRect().height > a.getBoundingClientRect().height ? b : a))
    const r = live.getBoundingClientRect()
    if (r.width < 8 || r.height < 4) return null
    return { x: r.x, y: r.y, width: r.width, height: r.height, text: (live.textContent ?? '').replace(/\s+/g, ' ').trim() }
  })

/**
 * Drag across the live line on our strip, the way a learner does with the mouse, and wait
 * for the capture popup it is supposed to open. Returns `{ opened, line, phrase }`.
 *
 * A drag rather than a triple-click for the same reason the snapshot harness uses one: a
 * native triple-click is sometimes delivered as a double-click and grabs a single word.
 *
 * DO NOT judge this by reading the selection back — it will be empty and the drag will look
 * like it failed. Two independent reasons, either one enough: a selection made inside a
 * shadow tree is invisible to `document.getSelection()` (the product reads it through the
 * host's own `shadowRoot.getSelection()`, RollingSubtitles.vue:539-546), and the capture
 * handler CLEARS the selection on mouseup once the phrase is in the popup. The popup opening
 * is the real, observable outcome; the selection is an implementation detail that has
 * already been tidied away by the time a check could look at it.
 */
export async function dragStripLine(page, { tries = 5, popupMs = 6000 } = {}) {
  const popup = page.getByRole('dialog', { name: 'Saved phrase' })
  let line = ''
  for (let i = 0; i < tries; i++) {
    const box = await stripLineBox(page)
    if (box) {
      line = box.text
      const midY = box.y + box.height / 2
      await page.mouse.move(box.x + 2, midY)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width - 2, midY, { steps: 20 })
      await page.mouse.up()
      try {
        await popup.waitFor({ state: 'visible', timeout: popupMs })
        const phrase = ((await popup.textContent()) ?? '').replace(/\s+/g, ' ').trim()
        return { opened: true, line, phrase }
      } catch {
        /* the live line moved on mid-drag, or the drag under-selected — try again */
      }
    }
    await sleep(700)
  }
  return { opened: false, line, phrase: '' }
}

export { EXTENSION_PATH, PROFILE_PATH }
