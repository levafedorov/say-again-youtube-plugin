import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTranscriptStore } from './transcript'

// DW-71. `stillTrying` is the single term that decides whether a video with no
// transcript yet gets the shimmering skeleton or the plain "No subtitles here" notice —
// the strip reads it and so does the player banner, so getting it wrong shows both or
// neither. These tests pin its inputs and, most importantly, its per-video reset:
// YouTube navigates without reloading, so a fact about the video we just left must not
// decide the one we just opened.
//
// The asymmetry decided by Lev on 2026-07-29 is the load-bearing part: NOT KNOWING counts
// as still trying. Being wrong in that direction costs a few seconds of shimmer before
// the honest notice arrives anyway; being wrong the other way tells someone whose video
// has captions that it has none — the lie this whole change exists to remove.

const VIDEO = 'VIDEO_A'
const OTHER = 'VIDEO_B'

describe('transcript store — caption availability (DW-71)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shimmers before the sniffer has answered — an unknown count is not an accusation', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    expect(store.captionTrackCount).toBeNull()
    expect(store.noCaptionTracks).toBe(false)
    expect(store.stillTrying).toBe(true)
  })

  it('a video carrying caption tracks is "still trying" while nothing has arrived', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    store.setCaptionTracks({ videoId: VIDEO, count: 35 })

    expect(store.noCaptionTracks).toBe(false)
    expect(store.stillTrying).toBe(true)
  })

  it('only a POSITIVE zero stops the shimmer — that is the one video the notice is honest about', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    store.setCaptionTracks({ videoId: VIDEO, count: 0 })

    expect(store.noCaptionTracks).toBe(true)
    expect(store.stillTrying).toBe(false)
  })

  it('stops trying once the sniffer reports its attempts exhausted', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    store.setCaptionTracks({ videoId: VIDEO, count: 6 })
    expect(store.stillTrying).toBe(true)

    store.markAutoCaptionsExhausted(VIDEO)

    // The tracks are still there — we simply stopped waiting for a body. This is the
    // exit from the shimmer for every video we could not read, unknown ones included:
    // an endless shimmer would be its own lie.
    expect(store.noCaptionTracks).toBe(false)
    expect(store.autoCaptionsExhausted).toBe(true)
    expect(store.stillTrying).toBe(false)
  })

  it('exhaustion alone ends the shimmer even when the track count was never learned', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    expect(store.stillTrying).toBe(true) // unknown → still trying

    store.markAutoCaptionsExhausted(VIDEO)

    expect(store.captionTrackCount).toBeNull()
    expect(store.stillTrying).toBe(false)
  })

  it('ignores an answer that belongs to a different video', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    store.setCaptionTracks({ videoId: OTHER, count: 0 })
    store.markAutoCaptionsExhausted(OTHER)

    expect(store.captionTrackCount).toBeNull()
    expect(store.autoCaptionsExhausted).toBe(false)
    // Neither message was filed, so this video is still simply unknown — and unknown
    // waits rather than accuses.
    expect(store.stillTrying).toBe(true)
  })

  it('forgets both facts on an SPA navigation, so the next video is judged on its own evidence', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    store.setCaptionTracks({ videoId: VIDEO, count: 0 })
    store.markAutoCaptionsExhausted(VIDEO)
    expect(store.stillTrying).toBe(false)

    store.reset(OTHER)

    expect(store.captionTrackCount).toBeNull()
    expect(store.autoCaptionsExhausted).toBe(false)
    // Back to unknown — the new video starts out shimmering, not accused.
    expect(store.stillTrying).toBe(true)

    // …and the new video's own answer takes effect straight away.
    store.setCaptionTracks({ videoId: OTHER, count: 0 })
    expect(store.stillTrying).toBe(false)
  })

  it('a late "no captions" for the PREVIOUS video cannot silence the new one', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    store.reset(OTHER) // the user navigated on

    store.setCaptionTracks({ videoId: VIDEO, count: 0 })

    expect(store.captionTrackCount).toBeNull()
    expect(store.stillTrying).toBe(true)
  })
})
