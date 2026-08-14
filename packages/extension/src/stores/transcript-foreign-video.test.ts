// THE DEFECT REPRODUCTION for the 1.2.1 prod report: "our subtitles appear, then a few
// seconds later two empty shimmering bars sit where they were, while YouTube's own
// captions carry on underneath" (prod-reports/1.2.1/image.png).
//
// WHAT WAS ACTUALLY MEASURED, because this file exists to pin a cause rather than a
// theory. The production build was run in a real Chromium against live youtube.com on
// 2026-08-14, with every `window` message between the MAIN-world sniffer and the app
// recorded. While the page was playing `dQw4w9WgXcQ`, YouTube's own player issued
//
//     GET /api/timedtext?v=rzO81StoLZM&lang=cs&tlang=en&fmt=json3   → 200, 1102 bytes
//
// and the sniffer forwarded it as an ordinary `timedtext-body` message tagged
// `videoId: "rzO81StoLZM"`. That id is not the video on screen: it is a Czech television
// commercial ("S novým Jarem je mytí účinnější") — the AD the player was about to show,
// fetched in the same document, through the same patched `fetch`, on the same wire as
// the real transcript. Whatever else may also produce one, that is a body for a video
// the viewer is not watching, arriving in the middle of watching another.
//
// The rest was reproduced live in the same session: with the strip drawn and reading the
// real transcript, ONE such foreign-tagged body was posted onto that channel, and the
// strip was replaced by the DW-71 skeleton on the very next frame and was still a
// skeleton twenty-five seconds later. Nothing repairs it — the words are still in the
// store, so no retry runs, nothing is exhausted, and no honest notice is ever reached.
//
// This test walks that sequence through the REAL pipeline — the real json3 parser, the
// real message listener, the real store, the real draw gate — because every one of those
// steps is where somebody would reasonably look for the fault, and only the last one has
// it. Before the guard in `setTranscript` the third assertion block fails: the store's
// `videoId` becomes the ad's, `showStrip` goes false and `showSkeleton` goes true.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTranscriptStore } from './transcript'
import { createMainWorldBodyTimingSource } from '../lib/capture/transcript-source-mainworld-body'
import { showStrip, showSkeleton, type CaptionLayerFloor } from '../lib/player-ui/strip-visibility'

const WATCHED = 'dQw4w9WgXcQ' // the video on screen
const AD = 'rzO81StoLZM' // the commercial whose caption track really did arrive

type Listener = (e: { data: unknown }) => void
let listeners: Listener[] = []
const originalWindow = (globalThis as { window?: unknown }).window

/** The smallest `window` the timing source uses: add/remove a `message` listener. */
function installFakeWindow() {
  listeners = []
  ;(globalThis as { window?: unknown }).window = {
    addEventListener: (type: string, fn: Listener) => {
      if (type === 'message') listeners.push(fn)
    },
    removeEventListener: (type: string, fn: Listener) => {
      if (type === 'message') listeners = listeners.filter((l) => l !== fn)
    },
  }
}

/** Post what the MAIN-world sniffer posts, in the shape it really posts it. */
function postBody(videoId: string | undefined, words: string[]) {
  const body = JSON.stringify({
    wireMagic: 'pb3',
    events: words.map((w, i) => ({
      tStartMs: i * 1000,
      dDurationMs: 1000,
      segs: [{ utf8: w, tOffsetMs: 0 }],
    })),
  })
  for (const l of [...listeners]) l({ data: { source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body } })
}

/** Nothing is suppressing the caption layer: a plain windowed player, captions on, no ad. */
const CLEAR_PLAYER: CaptionLayerFloor = {
  hasPlayer: true,
  nativeSuppressed: false,
  adPlaying: false,
  miniplayer: false,
  live: false,
  captionsOn: true,
}

describe('a transcript for a video we are not watching (prod 1.2.1: the strip goes blank)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    installFakeWindow()
  })
  afterEach(() => {
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = originalWindow
  })

  /**
   * The app as App.vue wires it: the sniffer's bodies are parsed by the timing source and
   * handed to the store, and the strip is drawn from the store by strip-visibility.
   *
   * `ready` restates RollingSubtitles.vue's `transcriptReady` (`store.captured &&
   * store.videoId !== '' && store.videoId === currentVideoId`) because a `.vue` file
   * cannot be unit-tested in this package — vitest runs in `node`, with no DOM. It is the
   * one restated term here, and it is three plain reads of the store rather than a rule.
   */
  function mountOn(videoId: string) {
    const store = useTranscriptStore()
    const source = createMainWorldBodyTimingSource((t) => store.setTranscript(t))
    store.reset(videoId) // App.vue onMounted: reset(adapter.getCurrentVideoId())
    const ready = (onScreen = videoId) =>
      store.captured && store.videoId !== '' && store.videoId === onScreen
    return {
      store,
      source,
      ready,
      strip: (onScreen = videoId) => showStrip(CLEAR_PLAYER, ready(onScreen)),
      skeleton: (onScreen = videoId) =>
        showSkeleton(CLEAR_PLAYER, ready(onScreen), store.stillTrying, Number.POSITIVE_INFINITY),
    }
  }

  it('keeps our strip when the AD the player is about to show hands over ITS caption track', () => {
    const app = mountOn(WATCHED)
    app.store.setCaptionTracks({ videoId: WATCHED, count: 6 })

    // 1. The real transcript lands and the person can read their subtitles.
    postBody(WATCHED, ['we', 'are', 'no', 'strangers', 'to', 'love'])
    expect(app.store.videoId).toBe(WATCHED)
    expect(app.store.captured).toBe(true)
    expect(app.strip()).toBe(true)
    expect(app.skeleton()).toBe(false)

    // 2. Seconds later YouTube fetches the commercial's captions and the sniffer, doing
    //    its job exactly right, forwards them tagged with the COMMERCIAL's id.
    postBody(AD, ['s', 'novym', 'jarem', 'je', 'myti', 'ucinnejsi'])

    // 3. The store must not have moved onto the ad, and the strip must still be there.
    //    This is the block that fails on the unguarded setTranscript: videoId became the
    //    ad's, so the strip vanished and the skeleton shimmered over a video whose
    //    transcript we were holding all along.
    expect(app.store.videoId).toBe(WATCHED)
    expect(app.store.words.map((w) => w.w).slice(0, 3)).toEqual(['we', 'are', 'no'])
    expect(app.strip()).toBe(true)
    expect(app.skeleton()).toBe(false)
  })

  it('and it does not come back on its own once it is lost — which is why the guard, not a retry', () => {
    // The state the defect leaves behind, spelled out so the shape of the fix is
    // justified: with words in hand nothing retries, nothing is exhausted, and the
    // "still trying" term stays true — so the shimmer has no exit at all.
    const app = mountOn(WATCHED)
    app.store.setCaptionTracks({ videoId: WATCHED, count: 6 })
    postBody(WATCHED, ['we', 'are', 'no', 'strangers'])

    postBody(AD, ['reklama'])

    expect(app.store.captured).toBe(true) // words present → no retry will ever run
    expect(app.store.stillTrying).toBe(true) // → the skeleton, not the honest notice
    expect(app.strip()).toBe(true) // …so the ONLY defence is not taking the body
  })

  it('still shows the first real transcript when the mount did not know the video yet', () => {
    // The trap in the obvious fix. App.vue mounts with reset(adapter.getCurrentVideoId()),
    // which is '' before the URL has answered; a strict equality guard would reject the
    // first real transcript for ever and the strip would never appear at all. "Not known
    // yet" is a third state, not a mismatch.
    const app = mountOn('')
    expect(app.store.videoId).toBe('')

    postBody(WATCHED, ['we', 'are', 'no', 'strangers'])

    expect(app.store.videoId).toBe(WATCHED)
    expect(app.strip(WATCHED)).toBe(true)
  })

  it('never lets an arriving transcript put the store back into "not known yet"', () => {
    // The feeder passes `d.videoId ?? ''`, so an untagged message would otherwise write
    // '' over a perfectly good id — which alone makes the strip vanish, because readiness
    // requires a NON-EMPTY id. An arrival may name a video; it may not un-name one.
    const app = mountOn(WATCHED)
    postBody(WATCHED, ['we', 'are', 'no', 'strangers'])

    postBody(undefined, ['untagged'])

    expect(app.store.videoId).toBe(WATCHED)
    expect(app.strip()).toBe(true)
  })

  it('drops the PREVIOUS video’s late transcript after an SPA navigation', () => {
    // The invariant the missing guard was presumably there to protect, and the one the
    // fix must not trade away: never the previous video's text on the new video.
    const app = mountOn(WATCHED)
    postBody(WATCHED, ['we', 'are', 'no', 'strangers'])

    app.store.reset(AD) // the viewer navigated on (YouTube does not reload)
    postBody(WATCHED, ['we', 'are', 'no', 'strangers']) // …and the old fetch answers late

    expect(app.store.videoId).toBe(AD)
    expect(app.store.captured).toBe(false)
    expect(showStrip(CLEAR_PLAYER, false)).toBe(false)
  })
})
