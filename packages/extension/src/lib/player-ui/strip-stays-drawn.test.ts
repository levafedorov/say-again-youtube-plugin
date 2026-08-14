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
import type { TranscriptWord, TranscriptCue } from '../capture/timedtext'

// batch/subtitle-strip-blanks, item 1 — S4 and S5, plus the reported defect played
// forward at the layer that decides what is on the screen.
//
// strip-visibility.test.ts already pins these two functions in isolation. This file is
// the other half of the same question and the reason the defect could exist at all: the
// functions were never wrong, the FACT fed into them changed under the viewer. So every
// scenario here drives the real store, composes the strip's readiness test exactly as
// RollingSubtitles.vue does, and asks what the caption layer would be showing.
//
// The readiness expression is quoted in the batch journal from RollingSubtitles.vue:343
//     store.captured && store.videoId !== '' && store.videoId === currentVideoId
// and the two surfaces are derived from it the way the component derives them.

const OPEN: CaptionLayerFloor = {
  hasPlayer: true,
  nativeSuppressed: false,
  adPlaying: false,
  miniplayer: false,
  live: false,
  captionsOn: true,
}

// Each reason to hand the caption line back to YouTube, one at a time, named as the
// viewer meets it (S5).
const SUPPRESSED: Array<[string, CaptionLayerFloor]> = [
  ['a YouTube ad is on screen', { ...OPEN, adPlaying: true }],
  ['the video is pinned to the corner mini-player', { ...OPEN, miniplayer: true }],
  ['the stream is live', { ...OPEN, live: true }],
  ['YouTube is suppressing its own caption line', { ...OPEN, nativeSuppressed: true }],
  ['the viewer switched captions off', { ...OPEN, captionsOn: false }],
  ['there is no player to draw on', { ...OPEN, hasPlayer: false }],
]

const ON_SCREEN = 'VIDEO_ON_SCREEN'
const PREVIOUS = 'VIDEO_PREVIOUS'

const words = (...tokens: string[]): TranscriptWord[] =>
  tokens.map((w, i) => ({ w, startMs: i * 1000, disp: w }))
const cues = (ws: TranscriptWord[]): TranscriptCue[] => [
  { startMs: ws[0]?.startMs ?? 0, text: ws.map((w) => w.w).join(' '), words: ws },
]
const THIS_VIDEO = words('perceived', 'i', 'didnt', 'even', 'know')
const OTHER_VIDEO = words('some', 'completely', 'different', 'video')

type Store = ReturnType<typeof useTranscriptStore>

const ready = (store: Store, currentVideoId: string): boolean =>
  store.captured && store.videoId !== '' && store.videoId === currentVideoId

/** What RollingSubtitles renders, both surfaces, from the live store. */
const surfaces = (store: Store, currentVideoId: string, floor: CaptionLayerFloor = OPEN) => ({
  strip: showStrip(floor, ready(store, currentVideoId)),
  skeleton: showSkeleton(
    floor,
    ready(store, currentVideoId),
    store.stillTrying,
    Date.now() - store.waitStartedAtMs,
  ),
})

// ---------------------------------------------------------------------------
// The defect, at the layer where it becomes something the viewer can see.
// ---------------------------------------------------------------------------

describe('the caption layer keeps showing the strip while the video plays on (S1/S2)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const upAndRunning = (): Store => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setCaptionTracks({ videoId: ON_SCREEN, count: 35 })
    vi.advanceTimersByTime(250) // the usual arrival time, below the appearance delay
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
    return store
  }

  it('the shimmering placeholder never takes the strip\'s place mid-playback', () => {
    const store = upAndRunning()
    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })

    // Five to ten seconds in, unprompted, a second timedtext body arrives without a
    // video id. This is the moment in prod-reports/1.2.1/image.png.
    vi.advanceTimersByTime(7000)
    store.setTranscript({ videoId: '', words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
  })

  it('nor when the late body belongs to a different video', () => {
    const store = upAndRunning()
    vi.advanceTimersByTime(7000)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
  })

  it('the strip is still there after a run of seeks', () => {
    const store = upAndRunning()

    for (let seek = 1; seek <= 4; seek += 1) {
      vi.advanceTimersByTime(3000)
      store.setTranscript({ videoId: '', words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
      expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
    }
  })

  it('the placeholder does not creep back in over the rest of a long video', () => {
    const store = upAndRunning()
    // Half an hour of playback with a stray unlabelled body every ten seconds.
    for (let t = 0; t < 30 * 60_000; t += 10_000) {
      vi.advanceTimersByTime(10_000)
      store.setTranscript({ videoId: '', words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
      expect(showSkeleton(OPEN, ready(store, ON_SCREEN), store.stillTrying, Date.now() - store.waitStartedAtMs)).toBe(false)
    }
    expect(showStrip(OPEN, ready(store, ON_SCREEN))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// S4 — the placeholder still earns its place.
// ---------------------------------------------------------------------------

describe('the placeholder still does the job it was built for (S4)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shimmers on a video whose transcript genuinely has not arrived, once 400 ms have passed', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)

    vi.advanceTimersByTime(SKELETON_DELAY_MS)

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: false, skeleton: true })
  })

  it('draws nothing at all while the wait is still shorter than the delay', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)

    vi.advanceTimersByTime(SKELETON_DELAY_MS - 1)

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: false, skeleton: false })
  })

  it('never shimmers on a video the server positively says carries no caption tracks', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setCaptionTracks({ videoId: ON_SCREEN, count: 0 })

    for (const t of [0, SKELETON_DELAY_MS, 5000, 3_600_000]) {
      vi.advanceTimersByTime(t)
      expect(surfaces(store, ON_SCREEN).skeleton).toBe(false)
    }
    // …and the plain notice is the thing that is allowed through instead.
    expect(store.stillTrying).toBe(false)
  })

  it('stops shimmering for good once the attempts are exhausted', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    vi.advanceTimersByTime(SKELETON_DELAY_MS)
    expect(surfaces(store, ON_SCREEN).skeleton).toBe(true)

    store.markAutoCaptionsExhausted(ON_SCREEN)

    expect(surfaces(store, ON_SCREEN).skeleton).toBe(false)
    vi.advanceTimersByTime(3_600_000)
    expect(surfaces(store, ON_SCREEN).skeleton).toBe(false)
  })

  it('gives way the instant the real transcript lands', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    vi.advanceTimersByTime(2000)
    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: false, skeleton: true })

    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
  })

  it('the two surfaces are never both on, for every combination there is', () => {
    // Brute force over the whole input space rather than over scenarios: mutual
    // exclusion is a structural claim and the cheapest way to keep it structural is to
    // enumerate. `strip && skeleton` must be false in all of them.
    for (const floor of [OPEN, ...SUPPRESSED.map(([, f]) => f)]) {
      for (const transcriptReady of [true, false]) {
        for (const stillTrying of [true, false]) {
          for (const waitedMs of [0, SKELETON_DELAY_MS - 1, SKELETON_DELAY_MS, 3_600_000]) {
            expect(
              showStrip(floor, transcriptReady) &&
                showSkeleton(floor, transcriptReady, stillTrying, waitedMs),
            ).toBe(false)
          }
        }
      }
    }
  })
})

// ---------------------------------------------------------------------------
// S5 — the Option-A floor is not weakened to get there.
// ---------------------------------------------------------------------------

describe('the Option-A floor still hands the caption line back to YouTube (S5)', () => {
  it.each(SUPPRESSED)('stops BOTH surfaces while %s', (_why, floor) => {
    expect(canDrawInCaptionLayer(floor)).toBe(false)
    for (const transcriptReady of [true, false]) {
      for (const stillTrying of [true, false]) {
        for (const waitedMs of [0, SKELETON_DELAY_MS, 3_600_000]) {
          expect(showStrip(floor, transcriptReady)).toBe(false)
          expect(showSkeleton(floor, transcriptReady, stillTrying, waitedMs)).toBe(false)
        }
      }
    }
  })

  it('draws the strip only when every one of those reasons is clear', () => {
    expect(canDrawInCaptionLayer(OPEN)).toBe(true)
    expect(showStrip(OPEN, true)).toBe(true)
  })
})

describe('the floor holds with the live store behind it (S5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(SUPPRESSED)('a ready transcript still draws nothing while %s', (_why, floor) => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
    vi.advanceTimersByTime(60_000)

    expect(surfaces(store, ON_SCREEN, floor)).toEqual({ strip: false, skeleton: false })
    // …and it is only the floor stopping it: with the floor open the strip is up.
    expect(surfaces(store, ON_SCREEN).strip).toBe(true)
  })

  it('an ad that starts mid-video hides the strip and brings it back afterwards, without a shimmer in between', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
    vi.advanceTimersByTime(30_000)

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
    expect(surfaces(store, ON_SCREEN, { ...OPEN, adPlaying: true })).toEqual({
      strip: false,
      skeleton: false,
    })
    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
  })

  it("never shows the previous video's text after an SPA navigation", () => {
    const store = useTranscriptStore()
    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    expect(surfaces(store, PREVIOUS).strip).toBe(true)

    store.reset(ON_SCREEN)

    // Nothing of the old video survives the navigation: no strip, no words.
    expect(surfaces(store, ON_SCREEN).strip).toBe(false)
    expect(store.wordCount).toBe(0)

    // …and the old video's answer, arriving late, cannot put it back on screen.
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    expect(surfaces(store, ON_SCREEN).strip).toBe(false)
    expect(store.wordCount).toBe(0)
  })

  it('the new video gets its own strip once its own transcript arrives (S6)', () => {
    const store = useTranscriptStore()
    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })

    store.reset(ON_SCREEN)
    vi.advanceTimersByTime(SKELETON_DELAY_MS)
    // The honest wait: shimmer, not the old text and not the "no subtitles" lie.
    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: false, skeleton: true })

    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(surfaces(store, ON_SCREEN)).toEqual({ strip: true, skeleton: false })
    expect(store.words.map((w) => w.w)).toEqual(THIS_VIDEO.map((w) => w.w))
  })
})
