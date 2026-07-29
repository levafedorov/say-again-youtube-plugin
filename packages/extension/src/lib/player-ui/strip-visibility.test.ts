import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import {
  canDrawInCaptionLayer,
  showSkeleton,
  showStrip,
  type CaptionLayerFloor,
} from './strip-visibility'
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
