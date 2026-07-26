// Live checks for the cross-video deck jump (DD-23, Story 11.3/11.4 + the 2026-07-26
// review fix). Neither of these can be run against the snapshot harness: one needs
// YouTube's real router and a real ad break, the other needs a stale timer to survive
// inside one real document.
//
// The video ids are ordinary public videos chosen only for being long-lived. If one of
// them is ever taken down the check fails for the wrong reason — override with
// LIVE_VIDEO_A / LIVE_VIDEO_B / LIVE_VIDEO_C.
import {
  clearSeeks, currentVideoId, liveCard, navigateInPage, openWatch,
  playCardFromDeck, probe, reseed, sleep, waitForLanding,
} from '../harness.mjs'

const A = process.env.LIVE_VIDEO_A || 'dQw4w9WgXcQ'
const B = process.env.LIVE_VIDEO_B || '9bZkp7q19f0'
const C = process.env.LIVE_VIDEO_C || 'kJQP7kiw5Fk'
const MOMENT = 120
const PHRASE = 'live deck-jump probe'

const card = () => liveCard({ videoId: B, timestamp: MOMENT, phrase: PHRASE, translation: 'сохранённая подпись' })

export const checks = [
  {
    name: 'deck jump lands on the saved moment, waiting out any ad',
    why: 'The whole DD-23 path — YouTube\'s own router accepts our navigation, and the landing waits ads out instead of scrubbing them.',
    async run({ page, serviceWorker, log }) {
      await reseed(serviceWorker, { cards: [card()] })
      await openWatch(page, A)
      await page.evaluate(() => { window.__saDoc = 1 })
      await playCardFromDeck(page, PHRASE)
      log('    card played — jump to the other video requested')

      const r = await waitForLanding(page, { videoId: B, target: MOMENT, log })
      const sameDocument = await page.evaluate(() => window.__saDoc === 1)

      if (!r.landed) {
        return r.stillAdvertising
          ? { status: 'inconclusive', detail: 'the observation window ran out while an ad was still on screen — re-run' }
          : { status: 'fail', detail: `never placed the position (last: ${JSON.stringify(r.last)})` }
      }
      if (!sameDocument) {
        return { status: 'fail', detail: 'the page fully reloaded — the in-page navigation did not take (DD-23 regression)' }
      }
      // Landing deliberately holds playback so the card can replay the phrase once,
      // instead of the moment playing twice (DD-23).
      if (r.last && r.last.paused !== true) {
        return { status: 'fail', detail: `landed at ${r.seek.to}s but did NOT hold playback — the phrase will play twice` }
      }
      return { status: 'pass', detail: `in-page, seek ${r.seek.from}s → ${r.seek.to}s, then held paused at ${r.last.time}s` }
    },
  },

  {
    name: 'a jump the user abandons never yanks them later',
    why: 'The 2026-07-26 fix. The landing watcher lives for up to five minutes so it can outlast an ad; abandoning the jump used to leave it armed, and returning to that video within the window snatched the user to a moment they had walked away from.',
    async run({ page, serviceWorker, log }) {
      await reseed(serviceWorker, { cards: [card()] })
      await openWatch(page, A)
      await page.evaluate(() => { window.__saDoc2 = 1 })
      await playCardFromDeck(page, PHRASE)
      log('    card played — jump requested')

      await sleep(1500) // the router is moving; do NOT let the landing finish
      // Both of the next two navigations must be CONFIRMED. The router ignores the event
      // while it is busy, and a detour that silently never happened would leave this
      // check sitting on the target video the whole time and still reporting PASS.
      if (!(await navigateInPage(page, C))) {
        return { status: 'inconclusive', detail: 'the detour never took — YouTube\'s router was busy, so the jump was never actually abandoned; re-run' }
      }
      log(`    changed my mind → ${await currentVideoId(page)}`)
      await sleep(10_000)

      // The return MUST be in-page: a reload would replace the document and take the
      // stale watcher with it, and the check would pass by measuring nothing.
      await clearSeeks(page)
      if (!(await navigateInPage(page, B))) {
        return { status: 'inconclusive', detail: 'never got back to the card\'s video in-page; re-run' }
      }
      const sameDocument = await page.evaluate(() => window.__saDoc2 === 1)
      if (!sameDocument) {
        return { status: 'inconclusive', detail: 'the document was replaced, so a stale watcher could not have survived either way — check is void' }
      }
      log(`    back on ${await currentVideoId(page)} in the same document — watching for a yank`)
      await sleep(30_000)

      const p = await probe(page)
      const yank = p.seeks.filter((s) => Math.abs(s.to - MOMENT) < 8)
      return yank.length
        ? { status: 'fail', detail: `YANKED to ${JSON.stringify(yank)} — the abandoned landing was still armed` }
        : { status: 'pass', detail: `no seek to ${MOMENT}s in 30s (seeks seen: ${JSON.stringify(p.seeks)})` }
    },
  },
]
