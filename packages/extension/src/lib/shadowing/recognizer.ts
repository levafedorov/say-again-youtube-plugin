// EXP-01 (AI shadowing): the microphone half — everything that can fail.
//
// Chrome ships the Web Speech API (`webkitSpeechRecognition`), which records from the
// microphone and returns text. We use it rather than recording audio ourselves and
// sending it to a service because it costs nothing, needs no backend, and — for an
// experiment whose whole question is "does anybody want this" — the cheapest thing
// that produces the moment is the right thing.
//
// PERMISSION. A content script runs in the page's origin, so Chrome asks the viewer
// for the microphone ON BEHALF OF www.youtube.com, and remembers the answer for
// youtube.com. That is why the panel says what it is about to ask for BEFORE the
// prompt appears: an unexplained microphone prompt on YouTube reads as a bug.
//
// LANGUAGE is hardcoded to English for the experiment — see LANG below.

/** English only for EXP-01: the caption track's own language is not plumbed through to
 *  the strip today, and threading it (sniffer → transcript source → store) is a change
 *  to shipped message shapes that this experiment has not earned yet. If shadowing
 *  survives, this is the first thing to fix — until then a viewer shadowing a non-English
 *  video gets scored against an English recogniser and will see it as broken. */
export const LANG = 'en-US'

/** Why an attempt ended without text. Each maps to one sentence the viewer can act on. */
export type ShadowingFailure =
  /** The browser has no Web Speech API (not Chrome, or stripped). */
  | 'unsupported'
  /** The viewer declined the microphone, or the site is blocked from using it. */
  | 'denied'
  /** No microphone, or it is held by something else. */
  | 'no-microphone'
  /** Heard nothing at all. */
  | 'silence'
  /** Recognition needs Google's servers and could not reach them. */
  | 'offline'
  /** Anything else the API reports. */
  | 'failed'

export interface Recognizer {
  /** Begin listening. Resolves with the recognised text, or rejects with a failure. */
  listen(): Promise<string>
  /** Stop early; a listen() in flight settles with whatever was heard so far. */
  stop(): void
}

type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function resolveCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** True when this browser can do shadowing at all — the panel hides itself otherwise. */
export function speechRecognitionAvailable(): boolean {
  return resolveCtor() !== null
}

/**
 * Map the API's error strings onto the six things we can actually tell the viewer.
 * `no-speech` is not an error to a learner — they simply did not speak — so it gets
 * its own value and its own (encouraging) sentence upstream.
 */
function toFailure(error: string): ShadowingFailure {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'denied'
    case 'audio-capture':
      return 'no-microphone'
    case 'no-speech':
      return 'silence'
    case 'network':
      return 'offline'
    default:
      return 'failed'
  }
}

export function createRecognizer(lang: string = LANG): Recognizer {
  const Ctor = resolveCtor()
  let active: SpeechRecognitionLike | null = null

  return {
    listen() {
      if (!Ctor) return Promise.reject<string>('unsupported' satisfies ShadowingFailure)
      // A second listen() while one is in flight would throw InvalidStateError from the
      // API itself; abandon the old one first so the button is never wedged.
      active?.abort()

      const rec = new Ctor()
      active = rec
      rec.lang = lang
      rec.continuous = false
      rec.interimResults = false
      rec.maxAlternatives = 1

      return new Promise<string>((resolve, reject) => {
        let heard: string | null = null
        let failure: ShadowingFailure | null = null

        rec.onresult = (e) => {
          heard = e.results[0]?.[0]?.transcript ?? ''
        }
        rec.onerror = (e) => {
          failure = toFailure(e.error)
        }
        // `onend` is the single settle point: it fires after a result, after an error and
        // after stop(), so every path lands here exactly once and the promise cannot be
        // left hanging by an API that reports the same attempt through three callbacks.
        rec.onend = () => {
          if (active === rec) active = null
          if (heard !== null) resolve(heard)
          else reject(failure ?? 'silence')
        }

        try {
          rec.start()
        } catch {
          if (active === rec) active = null
          reject('failed' satisfies ShadowingFailure)
        }
      })
    },

    stop() {
      active?.stop()
    },
  }
}
