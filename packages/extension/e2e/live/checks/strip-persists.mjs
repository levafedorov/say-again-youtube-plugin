// Live checks for the production defect in 1.2.1: OUR SUBTITLE STRIP GOES BLANK while the
// video keeps playing, and again after every seek (batch/subtitle-strip-blanks, S1 + S2).
//
// What the person reported, in their words: they open a captioned video, our strip appears
// and works — five to ten seconds later the text is gone and two shimmering empty bars sit
// in its place, while YouTube's own captions carry on underneath. Seeking reproduces it
// every time. `prod-reports/1.2.1/image.png` is that moment.
//
// WHY THIS CANNOT LIVE IN THE SNAPSHOT HARNESS. The specs next door hand the transcript to
// the extension by hand, once, and nothing ever sends a second one — so the thing that
// breaks the strip 5–10 seconds in (a further /api/timedtext body arriving from YouTube's
// real player, and again on every seek) simply does not happen there. The snapshot has no
// player to issue it. Only a real player on a real video produces the second arrival, so
// only here can the strip be watched surviving it.
//
// WHY A NAIVE VERSION OF THIS CHECK WOULD PASS ON THE BROKEN BUILD — the single most
// important thing about this file. The DW-71 skeleton is Teleported into the SAME shadow
// host as the reel (RollingSubtitles.vue:36-65). So on a defective build:
//
//     document.querySelector('[data-sayagain-strip]')      → still there
//     host.shadowRoot.lastElementChild.children.length      → still non-zero
//     "the extension is mounted"                            → still true
//
// and the viewer is looking at two empty bars. Anything short of naming the three states
// apart — REAL STRIP / PLACEHOLDER / NEITHER — is a check that goes green on the exact bug
// it was written for. That trichotomy lives in `readCaptionLayer` in harness.mjs; these
// checks are its consumers.
import { adShowing, readCaptionLayer, seekByProgressBar, seekTo, sleep, watchStrip } from '../harness.mjs'
import { reachStrip } from './capture.mjs'

// A LONG captioned video, on purpose, and not the one `checks/capture.mjs` uses.
//
// A short video only ever has a pre-roll, and a pre-roll cannot break a strip that is not
// on screen yet. What CAN is a mid-roll — an ad break starting while the viewer is already
// reading the strip — and YouTube only inserts those into long videos. The second half of
// the report ("the same happens after every seek") points the same way: seeking ACROSS a
// mid-roll cue point is what triggers a break on demand, which is why the forward seek
// below is a long one rather than a token nudge. Override with LIVE_VIDEO_LONG_CAPTIONS;
// the replacement must be long (15 min or more), carry an English caption track, and be
// ad-supported, or these checks lose the very thing they came for.
const VIDEO = process.env.LIVE_VIDEO_LONG_CAPTIONS || 'iG9CE55wbtY'

// How long we stare at an untouched, playing video before declaring the strip stable.
//
// The report says 5–10 seconds, so anything in that neighbourhood would be a check that
// only just catches its own defect and would miss a fix that merely delays it. 45 s is
// roughly five times the reported onset and still cheap next to the ad we may have just
// waited out. Ad time does not count towards it — see `judged` in watchStrip.
const HOLD_SECONDS = 45
// Below this much genuinely judgeable time the run has not seen enough to have an opinion,
// which is INCONCLUSIVE, not a pass and not a failure (a mid-roll can swallow most of a
// window and a measured pre-roll ran 75 s).
const MIN_JUDGED_SECONDS = 25
// After each seek: long enough that the reported "immediately after a seek" failure has
// every chance to appear, short enough that three seeks do not add two minutes to the run.
const AFTER_SEEK_SECONDS = 15
// The wall-clock ceilings the two windows above may stretch to when an ad break interrupts
// them. TRAP 5's number, doubled for the mid-roll case: a measured pre-roll ran 75 s, and
// the whole point of a seek across a cue point is to land INSIDE a break, so the window has
// to outlast one and still have time to judge the strip that follows it.
const HOLD_CEILING_SECONDS = 240
const AFTER_SEEK_CEILING_SECONDS = 180

/** The one sentence that says which of the three states the viewer is actually looking at. */
function describe(s) {
  if (s.state === 'skeleton') return 'the DW-71 PLACEHOLDER (the shimmering [data-sayagain-skeleton] bars) — our subtitles are gone and the viewer sees empty bars'
  if (s.state === 'strip') return `the REAL STRIP (${s.lines} lines, live line "${s.liveLine.slice(0, 50)}")`
  return `NEITHER strip nor placeholder — the caption line is YouTube's alone (${s.why})`
}

export const checks = [
  {
    name: 'the strip a viewer is already reading is still there a minute later, untouched',
    why: 'S1 — the 1.2.1 defect exactly: the strip appears, works, and 5–10 seconds later is replaced by the DW-71 placeholder while the same video plays on and YouTube\'s own captions keep working. Nothing in the snapshot harness can see it, because nothing there ever sends the extension a second transcript.',
    async run({ page, serviceWorker, log }) {
      const r = await reachStrip({ page, serviceWorker, log, videoId: VIDEO })
      if (r.kind !== 'ok') return { status: r.kind === 'fail' ? 'fail' : 'inconclusive', detail: r.detail }

      const start = await readCaptionLayer(page)
      if (start.state !== 'strip') {
        // reachStrip judges by text alone, which is right for what it is for; re-read
        // through the trichotomy so the starting state is stated in this check's own terms.
        return { status: 'fail', detail: `the run never actually started from a drawn strip: ${describe(start)}` }
      }
      log(`    strip is up at t=${start.time}s ("${start.liveLine.slice(0, 45)}") — now watching ${HOLD_SECONDS}s WITHOUT touching anything`)

      const w = await watchStrip(page, { seconds: HOLD_SECONDS, maxSeconds: HOLD_CEILING_SECONDS, log, videoId: start.videoId })

      if (w.ended) return { status: 'inconclusive', detail: `${w.ended} — the watch was measuring a different page; re-run` }
      if (!w.held) {
        return {
          status: 'fail',
          detail:
            `THE STRIP DID NOT SURVIVE BEING LEFT ALONE. It was drawing real text at t=${start.time}s ` +
            `("${start.liveLine.slice(0, 45)}"); ${w.elapsed}s later, with nothing touched, no navigation and ` +
            `no ad on screen (ad=${w.bad.ad}, same video, clock at t=${w.bad.time}s and ` +
            `${w.bad.paused ? 'paused' : 'still playing'}), the caption layer held ${describe(w.bad)}. ` +
            `Mount html: ${JSON.stringify(w.bad.html)}`,
        }
      }
      if (w.judged < MIN_JUDGED_SECONDS) {
        return { status: 'inconclusive', detail: `ads took ${w.adSeconds}s of the ${HOLD_SECONDS}s window, leaving only ${w.judged}s worth judging (the strip is suppressed for the whole of a break by design); re-run` }
      }
      return {
        status: 'pass',
        detail: `the strip held for ${w.judged}s of untouched playback (t=${start.time}s → ${w.last.time}s, ${w.adSeconds}s of that lost to ads), never once replaced by the placeholder; live line moved "${start.liveLine.slice(0, 30)}" → "${w.last.liveLine.slice(0, 30)}"`,
      }
    },
  },

  {
    name: 'seeking forward, then back, then by clicking the progress bar leaves the strip in place',
    why: 'S2 — the second half of the same report: every seek blanks the strip. A seek is the ordinary way a learner uses this product (jump back, hear the phrase again), so a strip that dies on one is a strip that dies constantly.',
    async run({ page, serviceWorker, log }) {
      // Reuse the strip the previous check left up rather than sitting out another ad
      // break; fall back to the full preamble when this file is run on its own.
      let now = await readCaptionLayer(page)
      if (now.state !== 'strip' || now.videoId !== VIDEO) {
        const r = await reachStrip({ page, serviceWorker, log, videoId: VIDEO })
        if (r.kind !== 'ok') return { status: r.kind === 'fail' ? 'fail' : 'inconclusive', detail: r.detail }
        now = await readCaptionLayer(page)
        if (now.state !== 'strip') return { status: 'fail', detail: `never reached a drawn strip to seek from: ${describe(now)}` }
      }

      const duration = now.duration
      if (!duration || duration < 90) {
        return { status: 'inconclusive', detail: `the video reports a duration of ${duration}s — too short to seek around in meaningfully; set LIVE_VIDEO_CAPTIONS to a longer captioned video` }
      }
      // A LONG jump forward, not a nudge: a mid-roll fires when the position crosses a cue
      // point, so a seek that stays inside the same minute cannot provoke the break the
      // report describes. Stay clear of both ends all the same — the last stretch has no
      // cues on many videos, and a strip with nothing to say there would look like the
      // defect. The way back is long too, so it crosses whatever it crossed going out.
      const forward = Math.min(now.time + duration * 0.45, duration - 60)
      const back = Math.max(5, forward - duration * 0.4)

      const done = []
      for (const step of [
        { what: `forward to ${forward.toFixed(0)}s`, go: () => seekTo(page, forward) },
        { what: `back to ${back.toFixed(0)}s`, go: () => seekTo(page, back) },
        { what: 'by clicking the progress bar at 35%', go: () => seekByProgressBar(page, 0.35) },
      ]) {
        const before = await readCaptionLayer(page)
        const s = await step.go()
        if (!s.took) {
          // A seek that never happened cannot have been survived. Saying PASS here is the
          // classic way a live check lies; say so instead and let the reader re-run.
          if (step.what.startsWith('by clicking')) {
            log(`    could not seek ${step.what} (${s.why}) — skipping that one, the two API seeks stand`)
            continue
          }
          return { status: 'inconclusive', detail: `the seek ${step.what} never took (${s.why ?? 'position did not move'}; stayed at ${s.to}s) — nothing was disturbed, so nothing was proved; re-run` }
        }
        log(`    seeked ${step.what} (${s.from}s → ${s.to}s) — watching ${AFTER_SEEK_SECONDS}s`)
        await sleep(1500) // let the player settle before judging the layer

        const w = await watchStrip(page, { seconds: AFTER_SEEK_SECONDS, maxSeconds: AFTER_SEEK_CEILING_SECONDS, log, videoId: before.videoId })
        if (w.ended) return { status: 'inconclusive', detail: `${w.ended} during the seek ${step.what}; re-run` }
        if (!w.held) {
          return {
            status: 'fail',
            detail:
              `THE STRIP DID NOT SURVIVE A SEEK. Before seeking ${step.what} it was drawing real text ` +
              `("${before.liveLine.slice(0, 45)}"); after the seek landed (${s.from}s → ${s.to}s) the caption ` +
              `layer held ${describe(w.bad)} — ad=${w.bad.ad}, clock at t=${w.bad.time}s. ` +
              `Mount html: ${JSON.stringify(w.bad.html)}`,
          }
        }
        if (w.judged < 5) {
          return { status: 'inconclusive', detail: `an ad covered the window after the seek ${step.what} (only ${w.judged}s judgeable) — the strip is suppressed for a whole break by design; re-run` }
        }
        const after = w.last
        // S2's second half: not merely "still there", but showing THIS position's words.
        // Soft, and deliberately so — a seek can land in a silent stretch where the live
        // line legitimately does not change, and failing on that would be a false red.
        const moved = after.liveLine !== '' && after.liveLine !== before.liveLine
        done.push(`${step.what}: strip held ${w.judged}s, live line ${moved ? `now "${after.liveLine.slice(0, 35)}"` : 'unchanged (landed inside the same cue)'}`)
      }

      if (done.length === 0) return { status: 'inconclusive', detail: 'no seek could be performed at all; re-run' }
      if (await adShowing(page)) log('    (an ad is on screen at the end of the run — the verdict above was reached before it)')
      return { status: 'pass', detail: done.join('; ') }
    },
  },
]
