// The `window` channel the MAIN-world sniffer answers on, treated as what it is:
// UNTRUSTED INPUT. Any script on youtube.com — YouTube's own, another extension's — can
// post on it, so what this listener does with a message is a security question and not a
// plumbing one (DD-32, SRS §4.19).
//
// Two properties are asserted here and neither is visible from a happy-path test:
//
//   1. The conflict event is CONSTRUCTED, never forwarded. The callback takes no
//      arguments at all, and a message announcing some other `kind` is not recognised.
//   2. It is announced AT MOST ONCE per listener. The property allowlist decides what a
//      value may be; nothing in it decides how many times an event may be raised, and
//      the count IS this event. A page that could raise it in a loop would fill the
//      200-slot analytics queue — which drops the OLDEST — with copies of one event and
//      evict every real one, and would keep the 30-minute session window permanently
//      refreshed so `session_started` never fired again.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { listenCaptionAvailability } from './transcript-source-mainworld-body'

type Listener = (e: { data: unknown }) => void

let listeners: Listener[] = []
const originalWindow = (globalThis as { window?: unknown }).window

/** The smallest `window` this module actually uses: add/remove a `message` listener. */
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

/** What a script on the page would post. */
function post(data: unknown) {
  for (const l of [...listeners]) l({ data })
}

const CONFLICT = {
  source: 'sayagain-sniffer',
  type: 'subtitle-conflict',
  kind: 'asr_track_mismatch',
  videoId: 'vid1',
}

function listen() {
  const handlers = {
    onCaptionTracks: vi.fn(),
    onAutoCaptionsExhausted: vi.fn(),
    onAsrTrackMismatch: vi.fn(),
  }
  const stop = listenCaptionAvailability(handlers)
  return { handlers, stop }
}

describe('the caption-availability channel is untrusted input (SRS §4.19, `subtitle_conflict_detected`)', () => {
  beforeEach(installFakeWindow)
  afterEach(() => {
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = originalWindow
  })

  it('announces the ASR mismatch with no arguments — nothing from the message travels', () => {
    const { handlers } = listen()
    post({ ...CONFLICT, kind: 'asr_track_mismatch', evil: 'a phrase somebody selected' })

    expect(handlers.onAsrTrackMismatch).toHaveBeenCalledTimes(1)
    expect(handlers.onAsrTrackMismatch).toHaveBeenCalledWith()
  })

  it('ignores a conflict announcing any other kind', () => {
    // The vocabulary belongs to this side of the boundary. `foreign_mutation` is a legal
    // member of the allowlist's enum, so a forwarding implementation would let a page
    // manufacture a rival-extension report out of nothing.
    const { handlers } = listen()
    post({ ...CONFLICT, kind: 'foreign_mutation' })
    post({ ...CONFLICT, kind: 'anything at all' })

    expect(handlers.onAsrTrackMismatch).not.toHaveBeenCalled()
  })

  it('ignores a message that is not the sniffer’s at all', () => {
    const { handlers } = listen()
    post({ ...CONFLICT, source: 'somebody-else' })
    post('a bare string')
    post(null)

    expect(handlers.onAsrTrackMismatch).not.toHaveBeenCalled()
  })

  it('announces it ONCE however many times the page says it', () => {
    // The count is the whole of this event, and the page controls how often it can be
    // triggered. Fifty raises would evict fifty real events from the bounded queue.
    const { handlers } = listen()
    for (let i = 0; i < 50; i++) post(CONFLICT)

    expect(handlers.onAsrTrackMismatch).toHaveBeenCalledTimes(1)
  })

  it('gives the next mounted video its own single announcement', () => {
    // The latch is per listener, and a listener is created per mount — a fresh video is
    // a fresh fact, so the bound must not silence it for the rest of the document.
    const first = listen()
    post(CONFLICT)
    first.stop()

    const second = listen()
    post(CONFLICT)

    expect(first.handlers.onAsrTrackMismatch).toHaveBeenCalledTimes(1)
    expect(second.handlers.onAsrTrackMismatch).toHaveBeenCalledTimes(1)
  })

  it('leaves the other two answers exactly as they were — they are not latched', () => {
    // These two only decide whether a skeleton shimmers, and they legitimately arrive
    // more than once per video. The latch above must not have leaked onto them.
    const { handlers } = listen()
    post({ source: 'sayagain-sniffer', type: 'caption-tracks', videoId: 'vid1', count: 2 })
    post({ source: 'sayagain-sniffer', type: 'caption-tracks', videoId: 'vid1', count: 0 })
    post({ source: 'sayagain-sniffer', type: 'auto-captions-exhausted', videoId: 'vid1' })
    post({ source: 'sayagain-sniffer', type: 'auto-captions-exhausted', videoId: 'vid1' })

    expect(handlers.onCaptionTracks).toHaveBeenCalledTimes(2)
    expect(handlers.onCaptionTracks).toHaveBeenNthCalledWith(1, { videoId: 'vid1', count: 2 })
    expect(handlers.onCaptionTracks).toHaveBeenNthCalledWith(2, { videoId: 'vid1', count: 0 })
    expect(handlers.onAutoCaptionsExhausted).toHaveBeenCalledTimes(2)
  })

  it('stops listening once unsubscribed', () => {
    const { handlers, stop } = listen()
    stop()
    post(CONFLICT)

    expect(handlers.onAsrTrackMismatch).not.toHaveBeenCalled()
  })

  it('a non-numeric track count is not an answer', () => {
    const { handlers } = listen()
    post({ source: 'sayagain-sniffer', type: 'caption-tracks', videoId: 'vid1', count: '0' })

    expect(handlers.onCaptionTracks).not.toHaveBeenCalled()
  })
})
