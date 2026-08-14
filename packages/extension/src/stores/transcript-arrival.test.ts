import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTranscriptStore } from './transcript'
import type { TranscriptWord, TranscriptCue } from '../lib/capture/timedtext'

// batch/subtitle-strip-blanks, item 1 — S1, S2, S6, and the trap named in the intake.
//
// What the person sees in prod 1.2.1 (prod-reports/1.2.1/image.png): they open a
// captioned video, our strip appears and reads correctly, and five to ten seconds later
// — without them touching anything — the words vanish and two empty shimmering bars sit
// in their place while YouTube's own captions carry on underneath. Seeking reproduces it
// every time.
//
// Nothing in this file renders anything. The strip is a .vue file and vitest runs in
// `node`, so what is pinned here is the FACT the strip renders from. The intake quotes
// it verbatim (RollingSubtitles.vue:343):
//
//     transcriptReady = store.captured && store.videoId !== '' && store.videoId === currentVideoId
//
// so a message that makes any of those three terms false is exactly the blank strip in
// the screenshot. These tests deliver such messages and assert the strip's three terms
// survive them.
//
// The messages themselves are the two shapes the store can actually be handed:
//   - one carrying NO video id. The feeder passes `d.videoId ?? ''`
//     (transcript-source-mainworld-body.ts:149), so "the body did not say which video it
//     is for" reaches the store as the empty string.
//   - one carrying a DIFFERENT video's id — the late answer for the page we just left,
//     which YouTube's reload-free navigation makes routine.
//
// The contract these are written against is the batch journal's Public interface (§13.4):
// a transcript for a different video is dropped exactly as setCaptionTracks and
// markAutoCaptionsExhausted already drop theirs; '' as the STORE's current id means "not
// yet known" and must not be read as "a different video"; and the store's videoId is
// never SET to '' by an arriving transcript.

const ON_SCREEN = 'VIDEO_ON_SCREEN'
const PREVIOUS = 'VIDEO_PREVIOUS'

/** The strip's own readiness test, quoted from RollingSubtitles.vue via the intake. */
const transcriptReady = (
  store: ReturnType<typeof useTranscriptStore>,
  currentVideoId: string,
): boolean => store.captured && store.videoId !== '' && store.videoId === currentVideoId

const words = (...tokens: string[]): TranscriptWord[] =>
  tokens.map((w, i) => ({ w, startMs: i * 1000, disp: w }))

const cues = (ws: TranscriptWord[]): TranscriptCue[] => [
  { startMs: ws[0]?.startMs ?? 0, text: ws.map((w) => w.w).join(' '), words: ws },
]

const THIS_VIDEO = words('perceived', 'i', 'didnt', 'even', 'know')
const OTHER_VIDEO = words('some', 'completely', 'different', 'video')

describe('the strip stays put while the same video keeps playing (S1)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('a second body that names no video does not blank the strip five seconds in', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    // The strip is up and the person is reading it.
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)

    // Seconds later, unprompted, a second timedtext body arrives that does not say which
    // video it belongs to — the feeder hands that to the store as ''.
    store.setTranscript({ videoId: '', words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    // Whatever the store decides to do with those words, the video on screen must still
    // have a transcript that belongs to it. Anything else IS the blank strip.
    expect(store.videoId).toBe(ON_SCREEN)
    expect(store.captured).toBe(true)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
  })

  it('a second body that names ANOTHER video does not blank the strip either', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)

    // A late answer for the page we already left. It has no business deciding this one.
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })

    expect(store.videoId).toBe(ON_SCREEN)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
    // …and the other video's text is not what the viewer is now reading (S5's invariant).
    expect(store.words.map((w) => w.w)).toEqual(THIS_VIDEO.map((w) => w.w))
  })

  it('an empty unlabelled body does not erase the words already on screen', () => {
    // The intake names three facts that could change under the viewer, and "the words
    // empty" is one of them. A body that parsed to nothing and does not say which video
    // it is for must not be able to take a working strip away. (The wider DW-70
    // empty-body question is outside this item's fence; this is only the half that would
    // show as the reported blank strip.)
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    store.setTranscript({ videoId: '', words: [], cues: [] })

    expect(store.captured).toBe(true)
    expect(store.wordCount).toBe(THIS_VIDEO.length)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
  })

  it('an empty body labelled with another video does not erase them either', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    store.setTranscript({ videoId: PREVIOUS, words: [], cues: [] })

    expect(store.captured).toBe(true)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
  })
})

describe('seeking leaves the strip in place (S2)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('survives a run of seeks, each one delivering another unlabelled body', () => {
    // What makes a fresh timedtext body arrive on every seek is the track's finding to
    // make, not this file's. What the acceptance demands is the same either way: however
    // many arrive, the strip is still showing this video's text afterwards.
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    for (let seek = 1; seek <= 5; seek += 1) {
      store.setTranscript({ videoId: '', words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
      expect(transcriptReady(store, ON_SCREEN)).toBe(true)
    }
  })

  it('survives seeks that deliver a body belonging to some other video', () => {
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    for (let seek = 1; seek <= 5; seek += 1) {
      store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
      expect(transcriptReady(store, ON_SCREEN)).toBe(true)
      expect(store.words.map((w) => w.w)).toEqual(THIS_VIDEO.map((w) => w.w))
    }
  })
})

// THE TRAP, and it is a test in its own right. App.vue:1251 resets with
// `adapter.getCurrentVideoId()`, and that is '' while the player has not answered. A
// guard that reads the store's '' as "a different video" would reject the first genuine
// transcript for ever and the strip would never appear at all — a worse defect than the
// one being fixed, and invisible to every test above, all of which start from a reset
// onto a real id.
describe('the first transcript is accepted even though we did not know the video yet', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it("accepts the first real transcript after reset('') — the player had not answered", () => {
    const store = useTranscriptStore()
    store.reset('') // App.vue's onMounted, before the player knows its video

    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(store.videoId).toBe(ON_SCREEN)
    expect(store.captured).toBe(true)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
  })

  it('accepts the first real transcript in a store nobody has reset at all', () => {
    // The store is built fresh per content-script mount and starts with videoId ''. A
    // transcript that beats the mount reset must land the same way.
    const store = useTranscriptStore()

    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(store.videoId).toBe(ON_SCREEN)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
  })

  it('still accepts a fuller body for the SAME video that arrives after the first', () => {
    // The other way to over-correct: refuse every message after the first. The sniffer
    // legitimately delivers a second, fuller body for the video we are on, and dropping
    // it would freeze the strip on a partial transcript.
    const store = useTranscriptStore()
    store.reset(ON_SCREEN)

    const partial = words('perceived', 'i')
    store.setTranscript({ videoId: ON_SCREEN, words: partial, cues: cues(partial) })
    expect(store.wordCount).toBe(partial.length)

    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(store.wordCount).toBe(THIS_VIDEO.length)
    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
  })
})

// S6 / S5's second half. The guard being added exists to keep a stale answer out; it
// must not, in doing so, let a stale answer back IN through the other door.
describe('an SPA navigation to another video lands clean (S6)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it("drops the previous video's words the moment we start waiting on a new one", () => {
    const store = useTranscriptStore()
    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    expect(transcriptReady(store, PREVIOUS)).toBe(true)

    store.reset(ON_SCREEN)

    expect(store.captured).toBe(false)
    expect(store.wordCount).toBe(0)
    expect(store.videoId).toBe(ON_SCREEN)
    // Nothing is drawn and YouTube's own caption line is visible — that is the floor.
    expect(transcriptReady(store, ON_SCREEN)).toBe(false)
  })

  it("a late transcript for the PREVIOUS video cannot repopulate the new one", () => {
    const store = useTranscriptStore()
    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    store.reset(ON_SCREEN) // the viewer clicked through

    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })

    expect(store.captured).toBe(false)
    expect(store.wordCount).toBe(0)
    expect(store.videoId).toBe(ON_SCREEN)
    expect(transcriptReady(store, ON_SCREEN)).toBe(false)
  })

  it("an unlabelled late body after the navigation never brings the old text back", () => {
    const store = useTranscriptStore()
    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    store.reset(ON_SCREEN)

    store.setTranscript({ videoId: '', words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })

    // Whether an unlabelled body may claim the video we are waiting on is the track's
    // design call, so this deliberately does not assert that half. What it does assert is
    // the invariant that is not negotiable: the store never ends up id-less, and the old
    // video's text is never what the strip is showing.
    expect(store.videoId).toBe(ON_SCREEN)
    expect(transcriptReady(store, PREVIOUS)).toBe(false)
  })

  it("the new video's own transcript still brings its strip up", () => {
    const store = useTranscriptStore()
    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    store.reset(ON_SCREEN)

    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(transcriptReady(store, ON_SCREEN)).toBe(true)
    expect(store.words.map((w) => w.w)).toEqual(THIS_VIDEO.map((w) => w.w))
  })

  it('two navigations in a row still leave only the last video showing', () => {
    const store = useTranscriptStore()
    const THIRD = 'VIDEO_THIRD'

    store.reset(PREVIOUS)
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    store.reset(ON_SCREEN)
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })
    store.reset(THIRD)

    // Both earlier answers now turn up late, in the order they were asked for.
    store.setTranscript({ videoId: PREVIOUS, words: OTHER_VIDEO, cues: cues(OTHER_VIDEO) })
    store.setTranscript({ videoId: ON_SCREEN, words: THIS_VIDEO, cues: cues(THIS_VIDEO) })

    expect(store.videoId).toBe(THIRD)
    expect(store.captured).toBe(false)
    expect(transcriptReady(store, THIRD)).toBe(false)
  })
})
