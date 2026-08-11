import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import {
  canDrawInCaptionLayer,
  showSkeleton,
  showStrip,
  type CaptionLayerFloor,
} from './strip-visibility'
import { SKELETON_DELAY_MS } from '../tuning'
import { useTranscriptStore } from '../../stores/transcript'

// DW-71. The point of these tests is the DECISION, not the pixels: which of the three
// things — the real strip, the shimmering skeleton, or nothing — the caption layer is
// allowed to draw. The animation itself converges on someone looking at it; whether it
// can appear over an ad does not, and that is what is asserted here.

// A player that is present, quiet and showing captions: every suppression term clear.
const OPEN: CaptionLayerFloor = {
  hasPlayer: true,
  nativeSuppressed: false,
  adPlaying: false,
  miniplayer: false,
  live: false,
  captionsOn: true,
}

// Each suppression condition, one at a time, as the user would meet it.
const SUPPRESSED: Array<[string, CaptionLayerFloor]> = [
  ['no player is rendered', { ...OPEN, hasPlayer: false }],
  ['YouTube is hiding its own caption line (fullscreen recs panel)', { ...OPEN, nativeSuppressed: true }],
  ['an ad is playing', { ...OPEN, adPlaying: true }],
  ['the video is in the corner mini-player', { ...OPEN, miniplayer: true }],
  ['the stream is live', { ...OPEN, live: true }],
  ['the user turned captions off', { ...OPEN, captionsOn: false }],
]

describe('canDrawInCaptionLayer', () => {
  it('lets us draw when the player is present and nothing is suppressing captions', () => {
    expect(canDrawInCaptionLayer(OPEN)).toBe(true)
  })

  it.each(SUPPRESSED)('refuses while %s', (_why, floor) => {
    expect(canDrawInCaptionLayer(floor)).toBe(false)
  })
})

describe('showStrip — the Option-A floor is unchanged by DW-71', () => {
  it('draws the strip once the transcript belongs to the video on screen', () => {
    expect(showStrip(OPEN, true)).toBe(true)
  })

  it('draws nothing while the transcript has not arrived', () => {
    expect(showStrip(OPEN, false)).toBe(false)
  })

  it.each(SUPPRESSED)('yields the caption line while %s, transcript or not', (_why, floor) => {
    expect(showStrip(floor, true)).toBe(false)
  })
})

describe('showSkeleton — the placeholder that replaces the "No subtitles here" lie', () => {
  it('shimmers when the video HAS caption tracks and no transcript has arrived yet', () => {
    expect(showSkeleton(OPEN, false, true)).toBe(true)
  })

  it('stays off on a video the server POSITIVELY says has no captions — that one gets the notice', () => {
    expect(showSkeleton(OPEN, false, false)).toBe(false)
  })

  it('stops the moment the attempts are exhausted, rather than shimmering forever', () => {
    // `stillTrying` is exactly "not known to be captionless AND we have not given up"
    // (transcript store); when the sniffer reports exhaustion it goes false and the
    // notice returns.
    expect(showSkeleton(OPEN, false, true)).toBe(true)
    expect(showSkeleton(OPEN, false, false)).toBe(false)
  })

  it('gives way the instant the real transcript lands', () => {
    expect(showSkeleton(OPEN, true, true)).toBe(false)
  })

  it.each(SUPPRESSED)('draws nothing while %s', (_why, floor) => {
    expect(showSkeleton(floor, false, true)).toBe(false)
  })

  it('is never on screen at the same time as the real strip', () => {
    for (const floor of [OPEN, ...SUPPRESSED.map(([, f]) => f)]) {
      for (const transcriptReady of [true, false]) {
        for (const stillTrying of [true, false]) {
          const both =
            showStrip(floor, transcriptReady) && showSkeleton(floor, transcriptReady, stillTrying)
          expect(both).toBe(false)
        }
      }
    }
  })

  it('is never on screen at the same time as the real strip, at any point in the wait', () => {
    // The same brute force as above with the appearance delay threaded through it. The
    // delay may only ever take the skeleton OFF screen, so this cannot start passing by
    // accident — if it ever widened the skeleton's window instead of narrowing it, the
    // pair above would still be green and this one would not.
    for (const floor of [OPEN, ...SUPPRESSED.map(([, f]) => f)]) {
      for (const transcriptReady of [true, false]) {
        for (const stillTrying of [true, false]) {
          for (const waitedMs of [0, SKELETON_DELAY_MS - 1, SKELETON_DELAY_MS, 60_000]) {
            const both =
              showStrip(floor, transcriptReady) &&
              showSkeleton(floor, transcriptReady, stillTrying, waitedMs)
            expect(both).toBe(false)
          }
        }
      }
    }
  })
})

// The appearance delay. Everything above decides WHETHER the placeholder belongs on
// screen; this decides whether it has waited long enough to be worth drawing. It was
// added because the skeleton was correct and still felt broken: transcripts normally
// arrive in two or three hundred milliseconds, so the shimmer flashed on every video
// opened, and a loading state that comes and goes before it is read looks like a fault
// in the page rather than like work in progress.
describe('showSkeleton — the appearance delay (nothing flashes on a fast video)', () => {
  it('draws nothing during the first moments of the wait', () => {
    expect(showSkeleton(OPEN, false, true, 0)).toBe(false)
    expect(showSkeleton(OPEN, false, true, 200)).toBe(false)
  })

  it('still draws nothing on the last millisecond before the delay is up', () => {
    expect(showSkeleton(OPEN, false, true, SKELETON_DELAY_MS - 1)).toBe(false)
  })

  it('shimmers once the wait has actually become a wait', () => {
    expect(showSkeleton(OPEN, false, true, SKELETON_DELAY_MS)).toBe(true)
    expect(showSkeleton(OPEN, false, true, 3000)).toBe(true)
  })

  it.each(SUPPRESSED)('keeps the placeholder off while %s, however long the wait ran', (_why, floor) => {
    // The delay narrows; it never overrides. An hour of waiting still buys nothing
    // during an ad or with captions switched off.
    expect(showSkeleton(floor, false, true, 3_600_000)).toBe(false)
  })

  it('a video the server says is captionless gets the notice, not a late shimmer', () => {
    expect(showSkeleton(OPEN, false, false, 3000)).toBe(false)
  })
})

// The two halves of the decision meet only in RollingSubtitles.vue, which no test in
// this package can render (vitest runs in `node`). Composing them here is the closest
// thing to a whole-client-side assertion we can make without a browser — and it is
// where the 2026-07-29 asymmetry actually bites: `showSkeleton` takes `stillTrying` as
// a plain boolean, so nothing above this point can tell "unknown" from "has tracks".
describe('the decision, composed with the store that feeds it', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  const skeletonFor = (store: ReturnType<typeof useTranscriptStore>) =>
    showSkeleton(OPEN, false, store.stillTrying)

  it('an UNKNOWN track count shimmers — we wait rather than accuse', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A') // the sniffer has not answered yet

    expect(store.captionTrackCount).toBeNull()
    expect(skeletonFor(store)).toBe(true)
  })

  it('a declared track list shimmers', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')
    store.setCaptionTracks({ videoId: 'VIDEO_A', count: 35 })

    expect(skeletonFor(store)).toBe(true)
  })

  it('a POSITIVE zero does not shimmer — the notice is honest about that video', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')
    store.setCaptionTracks({ videoId: 'VIDEO_A', count: 0 })

    expect(skeletonFor(store)).toBe(false)
  })

  it('an unknown video stops shimmering once the attempts are exhausted', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')
    expect(skeletonFor(store)).toBe(true)

    store.markAutoCaptionsExhausted('VIDEO_A')

    expect(skeletonFor(store)).toBe(false)
  })
})

// The three outcomes as a viewer meets them, played forward on the clock the store
// actually reads. Fake timers stand in for RollingSubtitles' per-frame `Date.now()`:
// there is no timeout anywhere in this path to fire, only a mark to measure from, which
// is the whole reason a navigation cannot strand a pending appearance.
describe('the wait, played forward', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // Exactly the expression RollingSubtitles renders from.
  const drawn = (store: ReturnType<typeof useTranscriptStore>, floor: CaptionLayerFloor = OPEN) =>
    showSkeleton(floor, store.captured, store.stillTrying, Date.now() - store.waitStartedAtMs)

  const WORDS = [{ w: 'hello', startMs: 0 }]
  const CUES = [{ text: 'hello', startMs: 0, words: WORDS }]

  it('a transcript that arrives in ~200 ms is never preceded by a shimmer at all', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')

    // Every frame of the wait, not just its ends: the flash being removed here lasted a
    // few frames, so a check only at 0 ms and at 200 ms could miss it entirely.
    for (let t = 0; t < 200; t += 16) {
      expect(drawn(store)).toBe(false)
      vi.advanceTimersByTime(16)
    }

    store.setTranscript({ videoId: 'VIDEO_A', words: WORDS, cues: CUES })

    // …and from here the real strip takes over, so nothing was ever drawn in its place.
    expect(drawn(store)).toBe(false)
    expect(store.captured).toBe(true)
  })

  it('a transcript that has not arrived by the delay gets the shimmer', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')

    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1)
    expect(drawn(store)).toBe(false)

    vi.advanceTimersByTime(1)
    expect(drawn(store)).toBe(true)

    // The wait the placeholder was built for.
    vi.advanceTimersByTime(3000)
    expect(drawn(store)).toBe(true)
  })

  it('the wait restarts on the next video, so its skeleton does not appear instantly', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')
    vi.advanceTimersByTime(5000)
    expect(drawn(store)).toBe(true)

    // The viewer clicks through to another video (SPA navigation → reset).
    store.reset('VIDEO_B')

    // The previous video's five seconds buy this one nothing — otherwise the flash the
    // delay removes would simply have moved to every video after the first.
    expect(drawn(store)).toBe(false)
    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1)
    expect(drawn(store)).toBe(false)

    vi.advanceTimersByTime(1)
    expect(drawn(store)).toBe(true)
  })

  it('an ad keeps the caption line clear no matter how long the wait ran', () => {
    const store = useTranscriptStore()
    store.reset('VIDEO_A')
    vi.advanceTimersByTime(60_000)

    expect(drawn(store, { ...OPEN, adPlaying: true })).toBe(false)
    expect(drawn(store)).toBe(true)
  })

  it('the plain notice keeps its own timing — the delay never postpones the truth', () => {
    // The notice is gated on `stillTrying` alone (App.vue's banner, behind its own 4 s
    // settle grace). A video the server calls captionless hands it through at once, and
    // the skeleton's delay has no say in that — otherwise the honest message would be
    // the one thing this change made slower.
    const store = useTranscriptStore()
    store.reset('VIDEO_A')
    store.setCaptionTracks({ videoId: 'VIDEO_A', count: 0 })

    expect(store.stillTrying).toBe(false)
    expect(drawn(store)).toBe(false)

    vi.advanceTimersByTime(SKELETON_DELAY_MS + 1000)
    expect(store.stillTrying).toBe(false)
    expect(drawn(store)).toBe(false)
  })
})
