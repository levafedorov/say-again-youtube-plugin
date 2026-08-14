// Live checks for the CAPTURE PATH — the one thing no other test in this repository
// touches (DW-70).
//
// Every spec in `e2e/*.spec.ts` hands the transcript to the extension by hand
// (`window.postMessage({ source: 'sayagain-sniffer', type: 'timedtext-body', ... })`), which
// starts the pipeline one step DOWNSTREAM of the piece that actually gets the transcript:
// the MAIN-world sniffer in `timedtext-sniffer.content.ts`. That script is the sole source
// of every transcript in the product. If it stops working the extension does not degrade,
// it does nothing at all — no strip, no capture, no cards — so it is simultaneously the
// highest-consequence and the least-covered code we have.
//
// These two checks are the only place the whole real chain runs end to end:
//
//   YouTube's player is asked for its ASR track  (sniffer, MAIN world)
//     → the player requests /api/timedtext        (YouTube)
//       → the sniffer reads the response body     (fetch/XHR patch)
//         → posts it to the isolated content script
//           → the transcript store parses it
//             → our strip draws it over the video
//               → a drag on a line opens the capture popup
//
// They cannot live in the snapshot harness by construction: the snapshot has no YouTube
// player, so there is no `/api/timedtext` to intercept and nothing for the sniffer to do.
import {
  adShowing, dragStripLine, forcePlay, openWatch, readStrip, reseed,
  snifferInstalled, waitForStrip, watchTimedtext,
} from '../harness.mjs'

// An ordinary long-lived public video that carries an English auto-generated (ASR) track.
// If it is ever taken down these checks fail for the wrong reason — override with
// LIVE_VIDEO_CAPTIONS.
export const VIDEO = process.env.LIVE_VIDEO_CAPTIONS || 'dQw4w9WgXcQ'

// Shared setup: land on the video, prove it is PLAYING, and wait for the strip. Returns a
// discriminated result so both checks report the same failure the same way.
//
// EXPORTED because `checks/strip-persists.mjs` needs the identical preamble and, more to
// the point, the identical vocabulary for the ways it can go wrong: an empty-bodied
// /api/timedtext (TRAP 6) and an ad that outlasts the window are INCONCLUSIVE there for the
// same reasons they are here, and a second, drifting copy of that reasoning is how one of
// the two eventually starts blaming the product for YouTube's behaviour. Importing this
// file does NOT run its checks twice — the runner collects `checks` from the files it
// listed, not from what they import.
export async function reachStrip({ page, serviceWorker, log, videoId = VIDEO }) {
  await reseed(serviceWorker, { cards: [] })
  const tt = watchTimedtext(page)
  try {
    await openWatch(page, videoId)

    // (a) Did the MAIN-world script reach the page at all? Cheapest possible probe, and it
    // separates "the sniffer is missing" from "the sniffer had nothing to capture" — two
    // causes with one identical symptom.
    if (!(await snifferInstalled(page))) {
      return { kind: 'fail', detail: 'the MAIN-world sniffer never installed its fetch/XHR patch — no transcript can ever arrive' }
    }

    // (b) A paused video renders no captions at all, so judging the strip now would be
    // measuring nothing. Prove the clock MOVED, not merely that play() resolved.
    const play = await forcePlay(page)
    if (!play.playing) {
      return { kind: 'inconclusive', detail: `playback never started (currentTime ${play.from} → ${play.to}) — nothing could have rendered; re-run` }
    }
    log(`    playing (t=${play.to?.toFixed?.(1)}s) — waiting for the transcript to come through the sniffer`)

    const strip = await waitForStrip(page, { log })
    if (strip.drawn) return { kind: 'ok', strip, tt }

    // Not drawn. Say WHY. Each branch is a different failure in a different place, and all
    // four look identical on screen — a video with no subtitles. The ORDER matters: the
    // wire evidence is checked before the ad, because "every caption body came back empty"
    // explains the whole run on its own, whereas an ad that merely happened to be on screen
    // when the window expired explains nothing and would mask it (that is exactly what the
    // first version of this check did, and it blamed an ad for a withheld transcript).
    const served = tt.records.filter((r) => r.bytes > 0)
    if (tt.records.length > 0 && served.length === 0) {
      // TRAP 6 in harness.mjs. Not a product failure, and saying otherwise would send the
      // next person hunting a bug that is not there.
      return {
        kind: 'inconclusive',
        detail: `YouTube answered all ${tt.records.length} /api/timedtext request(s) with an EMPTY body — it is withholding captions from this browser, so nothing existed for the sniffer to capture. This is not a product failure. Check that launch() still drops --enable-automation and passes --disable-blink-features=AutomationControlled (harness TRAP 6), then re-run`,
      }
    }
    if (strip.stillAdvertising) {
      return { kind: 'inconclusive', detail: 'the observation window ran out while an ad was still on screen — the strip is suppressed for the whole of an ad break; re-run' }
    }
    if (tt.records.length === 0) {
      return { kind: 'fail', detail: 'YouTube was never asked for a caption body — the sniffer\'s auto-enable never picked an ASR track (no /api/timedtext request at all)' }
    }
    return {
      kind: 'fail',
      detail: `YouTube served a real transcript (${served.map((r) => r.bytes).join('+')} bytes) but the strip never drew — the sniffer, the postMessage bridge or the transcript store dropped it. Host shadow held ${JSON.stringify(strip.html)}`,
    }
  } finally {
    tt.stop()
  }
}

export const checks = [
  {
    name: 'the real sniffer captures YouTube\'s own transcript and the strip draws it',
    why: 'The MAIN-world sniffer is the sole source of every transcript in the product, and no other test in the repository exercises it (DW-70). If it breaks, the extension does nothing at all — and this is the only check that would notice.',
    async run({ page, serviceWorker, log }) {
      const r = await reachStrip({ page, serviceWorker, log })
      if (r.kind !== 'ok') return { status: r.kind === 'fail' ? 'fail' : 'inconclusive', detail: r.detail }
      const bytes = r.tt.records.filter((x) => x.bytes > 0).map((x) => x.bytes)
      return {
        status: 'pass',
        detail: `strip drew after ${r.strip.seconds}s from a real ${bytes.join('+')}-byte /api/timedtext body: "${r.strip.text.slice(0, 70)}"`,
      }
    },
  },

  {
    name: 'a phrase dragged on that strip opens the capture popup',
    why: 'Proves the captured transcript is real enough to CAPTURE from, not just to paint: the words carry the per-word timings the popup and the saved card are built on. A strip that renders but yields nothing on selection is a silent dead end.',
    async run({ page, serviceWorker, log }) {
      // Deliberately NOT reseeding blindly (TRAP 2 is about panel state the checks toggle;
      // nothing here writes storage). If the previous check already left the strip up on
      // this page we go straight to the drag instead of sitting out another ad break.
      let strip = await readStrip(page)
      if (!strip.drawn) {
        const r = await reachStrip({ page, serviceWorker, log })
        if (r.kind !== 'ok') return { status: r.kind === 'fail' ? 'fail' : 'inconclusive', detail: r.detail }
        strip = r.strip
      }
      if (await adShowing(page)) {
        return { status: 'inconclusive', detail: 'an ad started before the drag — the strip is suppressed during ads; re-run' }
      }

      log(`    dragging the live line of "${strip.text.slice(0, 50)}…"`)
      const r = await dragStripLine(page)
      if (!r.opened) {
        return {
          status: 'fail',
          detail: r.line
            ? `dragged across the live line ("${r.line.slice(0, 50)}") but the capture popup never opened`
            : 'the strip drew, yet it exposes no selectable line to drag across',
        }
      }
      return { status: 'pass', detail: `dragged "${r.line.slice(0, 50)}" → the capture popup opened showing "${r.phrase.slice(0, 60)}"` }
    },
  },
]
