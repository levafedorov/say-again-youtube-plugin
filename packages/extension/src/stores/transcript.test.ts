import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTranscriptStore } from './transcript'

// DW-71. `stillTrying` is the single term that decides whether a video with no
// transcript yet gets the shimmering skeleton or the plain "No subtitles here" notice —
// the strip reads it and so does the player banner, so getting it wrong shows both or
// neither. These tests pin its three inputs and, most importantly, its per-video reset:
// YouTube navigates without reloading, so a fact about the video we just left must not
// decide the one we just opened.

const VIDEO = 'VIDEO_A'
const OTHER = 'VIDEO_B'

describe('transcript store — caption availability (DW-71)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('does not shimmer before the sniffer has answered — an unknown video falls back to the notice', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    expect(store.captionTrackCount).toBeNull()
    expect(store.hasCaptionTracks).toBe(false)
    expect(store.stillTrying).toBe(false)
  })

  it('a video carrying caption tracks is "still trying" while nothing has arrived', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    store.setCaptionTracks({ videoId: VIDEO, count: 35 })

    expect(store.hasCaptionTracks).toBe(true)
    expect(store.stillTrying).toBe(true)
  })

  it('a video with an EMPTY track list is not "still trying" — the notice is honest there', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    store.setCaptionTracks({ videoId: VIDEO, count: 0 })

    expect(store.hasCaptionTracks).toBe(false)
    expect(store.stillTrying).toBe(false)
  })

  it('stops trying once the sniffer reports its attempts exhausted', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    store.setCaptionTracks({ videoId: VIDEO, count: 6 })
    expect(store.stillTrying).toBe(true)

    store.markAutoCaptionsExhausted(VIDEO)

    // The tracks are still there — we simply stopped waiting for a body.
    expect(store.hasCaptionTracks).toBe(true)
    expect(store.autoCaptionsExhausted).toBe(true)
    expect(store.stillTrying).toBe(false)
  })

  it('ignores an answer that belongs to a different video', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)

    store.setCaptionTracks({ videoId: OTHER, count: 35 })
    store.markAutoCaptionsExhausted(OTHER)

    expect(store.captionTrackCount).toBeNull()
    expect(store.autoCaptionsExhausted).toBe(false)
    expect(store.stillTrying).toBe(false)
  })

  it('forgets both facts on an SPA navigation, so the next video is judged on its own evidence', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    store.setCaptionTracks({ videoId: VIDEO, count: 35 })
    store.markAutoCaptionsExhausted(VIDEO)

    store.reset(OTHER)

    expect(store.captionTrackCount).toBeNull()
    expect(store.autoCaptionsExhausted).toBe(false)
    expect(store.stillTrying).toBe(false)

    // …and the new video's own answer takes effect straight away.
    store.setCaptionTracks({ videoId: OTHER, count: 2 })
    expect(store.stillTrying).toBe(true)
  })

  it('a late answer for the PREVIOUS video cannot make the new one shimmer', () => {
    const store = useTranscriptStore()
    store.reset(VIDEO)
    store.reset(OTHER) // the user navigated on

    store.setCaptionTracks({ videoId: VIDEO, count: 35 })

    expect(store.stillTrying).toBe(false)
  })
})
