import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTranscriptStore } from './transcript'
import type { TranscriptWord, TranscriptCue } from '../lib/capture/timedtext'

// EXP-01 (AI shadowing) — the caption track's language, carried beside the cues.
//
// What the person sees when this breaks: they open a Spanish video, click a line, press
// the microphone and read the sentence back perfectly — and the panel scores them near
// zero with every word red. Nothing looks broken; the recogniser was simply listening
// for English. That failure is invisible from the outside, which is why the language is
// pinned here rather than left to the panel.
//
// The value's whole journey is: the timedtext URL names it → the MAIN-world sniffer puts
// it on the `timedtext-body` message → the feeder passes it to `setTranscript` → here.

const WORDS: TranscriptWord[] = [{ w: 'hola', startMs: 0 }]
const CUES: TranscriptCue[] = [{ startMs: 0, text: 'hola', words: WORDS }]

describe('the transcript store remembers which language the cues are in', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('starts out not knowing', () => {
    expect(useTranscriptStore().lang).toBe('')
  })

  it('takes the language the arriving transcript names', () => {
    const store = useTranscriptStore()
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: 'es' })
    expect(store.lang).toBe('es')
  })

  it('is not erased by a later body for the same video that names no language', () => {
    const store = useTranscriptStore()
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: 'es' })
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: '' })
    expect(store.lang).toBe('es')
  })

  it('follows a track change on the same video', () => {
    const store = useTranscriptStore()
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: 'es' })
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: 'fr' })
    expect(store.lang).toBe('fr')
  })

  it('is dropped with everything else when the store resets for a new video', () => {
    const store = useTranscriptStore()
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: 'es' })
    store.reset()
    expect(store.lang).toBe('')
  })

  it('is ignored along with the rest of a transcript meant for another video', () => {
    const store = useTranscriptStore()
    store.setTranscript({ videoId: 'V', words: WORDS, cues: CUES, lang: 'es' })
    store.setTranscript({ videoId: 'OTHER', words: WORDS, cues: CUES, lang: 'ja' })
    expect(store.lang).toBe('es')
  })
})
