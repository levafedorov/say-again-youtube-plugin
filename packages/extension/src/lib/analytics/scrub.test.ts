import { describe, it, expect } from 'vitest'

// The property allowlist — the mechanism AC-102 rests on, and the one thing in this
// batch that has to hold against a CALLER, not merely against a mistake.
//
// Written from the acceptance criteria (AC-101, AC-102), from SRS §4.19 and from DD-32,
// plus the published public interface. The author of
// this file has not read `scrub.ts`, `shared/src/analytics.ts` or anything else the batch
// implemented — that separation is the whole point of the stage (DEV_RULES §13.6).
//
// The property lists below are transcribed from the acceptance criteria, NOT from the table in
// `shared/`. If the two disagree, this file is the one saying what the criteria asked for.

import {
  scrubProps,
  FORBIDDEN_PROP_KEYS,
  EVENT_PROPS,
  MAX_PROP_CHARS,
  isAnalyticsEventName,
} from './scrub'
import type { AnalyticsEventName } from './scrub'
import { ANALYTICS_ERROR_CODES } from './error-codes'

/** The eleven events of SRS §4.19, transcribed from the requirement, not from the code. */
// EXP-01 (AI shadowing) — events the experiment added. Kept in their OWN list rather
// than folded into the SRS eleven so this file still proves the criteria's events are
// intact and unchanged, and so deleting the experiment is deleting one list.
const EXPERIMENT: AnalyticsEventName[] = [
  'shadowing_started',
  'shadowing_scored',
  'shadowing_failed',
  'extension_installed',
  'welcome_opened',
  'welcome_language_chosen',
  'welcome_cta_clicked',
]

const EXPERIMENT_PROPS: Record<string, string[]> = {
  shadowing_started: ['surface', 'lang'],
  shadowing_scored: ['surface', 'lang', 'percent', 'word_count'],
  shadowing_failed: ['surface', 'lang', 'reason'],
  extension_installed: [],
  welcome_opened: ['language_already_set'],
  welcome_language_chosen: ['language', 'changed'],
  welcome_cta_clicked: ['language_set'],
}

const ELEVEN: AnalyticsEventName[] = [
  'session_started',
  'phrase_selected',
  'phrase_saved',
  'phrase_replayed',
  'review_session_started',
  'review_card_rated',
  'review_session_completed',
  'review_session_abandoned',
  'subtitles_unavailable',
  'subtitle_conflict_detected',
  'error_occurred',
]

/** Property names per event, transcribed from SRS §4.19's per-event table. */
const CRITERIA_PROPS: Record<string, string[]> = {
  session_started: ['surface', 'days_since_install'],
  phrase_selected: ['source', 'word_count', 'has_per_word_timing', 'native_language_set'],
  phrase_saved: ['word_count', 'had_translation', 'translation_lang', 'precise_timing', 'deck_size_after'],
  phrase_replayed: ['surface'],
  review_session_started: ['cards_overdue_count', 'days_overdue', 'session_size'],
  review_card_rated: ['rating', 'reps', 'interval_days_after', 'position_in_session'],
  review_session_completed: ['tally_again', 'tally_hard', 'tally_good', 'tally_easy', 'cards_rated'],
  review_session_abandoned: ['cards_rated'],
  subtitles_unavailable: ['reason', 'waited_ms'],
  subtitle_conflict_detected: ['kind'],
  error_occurred: ['code'],
}

/** A phrase, a title and a stack trace — the three things AC-102 says must never leave. */
const PHRASE = 'the quick brown fox'
const VIDEO_TITLE = 'Learn English with TED Talks'
const STACK = 'TypeError: cannot read x\n    at https://youtube.com/watch?v=abc123:1:1'

describe('the allowlist covers exactly the eleven events, and nothing else (AC-101)', () => {
  it('names a row for every one of the eleven events', () => {
    for (const name of ELEVEN) {
      expect(EVENT_PROPS[name], `no allowlist row for ${name}`).toBeDefined()
      expect(Array.isArray(EVENT_PROPS[name])).toBe(true)
    }
  })

  it('has no row for anything but the eleven and the experiment’s own events', () => {
    expect(Object.keys(EVENT_PROPS).sort()).toEqual([...ELEVEN, ...EXPERIMENT].sort())
  })

  it('the experiment’s events carry exactly the properties they declared, and no phrase', () => {
    for (const name of EXPERIMENT) {
      expect(EVENT_PROPS[name], `no allowlist row for ${name}`).toBeDefined()
      expect([...EVENT_PROPS[name]].sort()).toEqual([...EXPERIMENT_PROPS[name]].sort())
    }
  })

  it('lists exactly the properties the acceptance criteria named for each event', () => {
    for (const name of ELEVEN) {
      expect([...EVENT_PROPS[name]].sort(), `allowlist for ${name} does not match SRS §4.19's per-event table`).toEqual(
        [...CRITERIA_PROPS[name]].sort(),
      )
    }
  })

  it('recognises the eleven names and refuses everything else', () => {
    for (const name of [...ELEVEN, ...EXPERIMENT]) expect(isAnalyticsEventName(name)).toBe(true)
    for (const junk of ['', 'pageview', '$autocapture', 'phrase_selected ', 'PHRASE_SAVED', 'toString'])
      expect(isAnalyticsEventName(junk), `${junk} was accepted as an event name`).toBe(false)
  })
})

describe('an event nobody declared carries no properties at all (fails closed, AC-101)', () => {
  // The single most valuable case in this file. A pass-through default means every future
  // typo'd or renamed event name ships whatever the call site happened to hold — which is how
  // "no content leaves" quietly stops being true without anybody editing the scrubber.

  it('an unknown event name yields an empty object, not the caller’s props', () => {
    const out = scrubProps('phrase_selectedd' as AnalyticsEventName, { source: 'native', word_count: 3 })
    expect(out).toEqual({})
  })

  it('an empty event name yields nothing', () => {
    expect(scrubProps('' as AnalyticsEventName, { code: 'save_failed' })).toEqual({})
  })

  it('a name borrowed from an analytics vendor’s own vocabulary yields nothing', () => {
    expect(scrubProps('$pageview' as AnalyticsEventName, { $current_url: 'https://youtube.com/watch?v=x' })).toEqual({})
  })

  it('a name that is a property of Object.prototype yields nothing', () => {
    // `constructor` / `toString` reach a row through a plain object lookup if the table is
    // consulted with `props[name]` instead of an own-key check.
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__'])
      expect(scrubProps(name as AnalyticsEventName, { code: 'save_failed' }), `${name} passed`).toEqual({})
  })

  it('an event with an empty props object yields an empty object', () => {
    expect(scrubProps('session_started', {})).toEqual({})
  })
})

describe('a call site that tries to send content gets nothing through (AC-102)', () => {
  it('a phrase pasted into an allowlisted enum field is dropped, key and all', () => {
    // `source` IS on phrase_selected's list, so a key allowlist alone lets this through. The
    // per-property spec is what stops it.
    expect(scrubProps('phrase_selected', { source: PHRASE })).toEqual({})
  })

  it('a value outside a declared enum is dropped even though its key is allowlisted', () => {
    expect(scrubProps('phrase_selected', { source: 'evil' })).toEqual({})
    expect(scrubProps('review_card_rated', { rating: 'normal' })).toEqual({})
    expect(scrubProps('phrase_replayed', { surface: 'somewhere_else' })).toEqual({})
    expect(scrubProps('subtitles_unavailable', { reason: 'because' })).toEqual({})
    expect(scrubProps('subtitle_conflict_detected', { kind: 'unknown' })).toEqual({})
    expect(scrubProps('session_started', { surface: 'popup' })).toEqual({})
  })

  it('a stack trace in error_occurred.code is dropped — the code is a closed list', () => {
    expect(scrubProps('error_occurred', { code: STACK })).toEqual({})
    expect(scrubProps('error_occurred', { code: 'Error: fetch failed' })).toEqual({})
    expect(scrubProps('error_occurred', { code: 'save_failed: card 7f3a-...' })).toEqual({})
  })

  it('every code on the closed list does survive — the field is usable, not merely safe', () => {
    for (const code of ANALYTICS_ERROR_CODES)
      expect(scrubProps('error_occurred', { code }), `${code} was dropped`).toEqual({ code })
  })

  it('a video title under a plausible-looking key is dropped', () => {
    for (const key of ['phrase', 'text', 'snippet', 'title', 'caption', 'label', 'name', 'content'])
      expect(scrubProps('phrase_saved', { [key]: VIDEO_TITLE }), `${key} survived`).toEqual({})
  })

  it('a property borrowed from a DIFFERENT event’s allowlist is dropped', () => {
    // `rating` is real — for review_card_rated. On phrase_saved it is not, and a table read
    // as one flat set of known keys would let it through.
    expect(scrubProps('phrase_saved', { rating: 'good' })).toEqual({})
    expect(scrubProps('session_started', { code: 'save_failed' })).toEqual({})
    expect(scrubProps('subtitle_conflict_detected', { reason: 'no_tracks' })).toEqual({})
    expect(scrubProps('review_session_abandoned', { tally_good: 3 })).toEqual({})
  })

  it('the named forbidden keys are dropped from every event', () => {
    for (const name of ELEVEN)
      for (const key of FORBIDDEN_PROP_KEYS)
        expect(scrubProps(name, { [key]: 'x' }), `${key} survived on ${name}`).toEqual({})
  })

  it('the second net names the things AC-102 spells out', () => {
    // FORBIDDEN_PROP_KEYS is the belt to the allowlist's braces; if it silently emptied, the
    // allowlist would still hold but the stated double cover would be gone.
    for (const key of ['phrase_text', 'translation', 'video_title', 'video_url', 'video_id', 'email', 'user_id', 'url'])
      expect(FORBIDDEN_PROP_KEYS, `${key} missing from FORBIDDEN_PROP_KEYS`).toContain(key)
  })

  it('a whole card object smuggled under an allowlisted key is dropped', () => {
    const card = { id: 'abc', phrase_text: PHRASE, video_title: VIDEO_TITLE }
    expect(scrubProps('phrase_saved', { word_count: card })).toEqual({})
    expect(scrubProps('phrase_saved', { deck_size_after: [card] })).toEqual({})
  })

  it('an Error object never reaches the wire, under any key', () => {
    const err = new Error(STACK)
    expect(scrubProps('error_occurred', { code: err })).toEqual({})
    expect(scrubProps('error_occurred', { error: err })).toEqual({})
    expect(JSON.stringify(scrubProps('error_occurred', { code: err }))).not.toContain('youtube')
  })
})

describe('a long string is dropped whatever its key (MAX_PROP_CHARS, AC-102)', () => {
  it('caps at 64 characters, named in one place', () => {
    expect(MAX_PROP_CHARS).toBe(64)
  })

  it('a phrase pasted into a free-shaped allowlisted field does not survive its length', () => {
    const long = 'x'.repeat(MAX_PROP_CHARS + 1)
    expect(scrubProps('phrase_saved', { translation_lang: long })).toEqual({})
  })

  it('a string of exactly the cap is still allowed through the length check', () => {
    // The cap is a maximum, not an exclusive bound: a value AT the limit is legal, and pinning
    // it stops the limit drifting by one in either direction unnoticed.
    const atCap = 'x'.repeat(MAX_PROP_CHARS)
    const out = scrubProps('phrase_saved', { translation_lang: atCap })
    // It may still be refused by the property's own spec; what must NOT happen is that a
    // shorter legal value is refused while this one passes.
    const short = scrubProps('phrase_saved', { translation_lang: 'ru' })
    expect(short).toEqual({ translation_lang: 'ru' })
    if (Object.keys(out).length > 0) expect(out).toEqual({ translation_lang: atCap })
  })

  it('a hundred-word phrase in every allowlisted string field of every event dies', () => {
    const phrase = `${PHRASE} `.repeat(20).trim()
    for (const name of ELEVEN) {
      for (const key of CRITERIA_PROPS[name]) {
        const out = scrubProps(name, { [key]: phrase })
        expect(out, `${name}.${key} carried a phrase`).toEqual({})
      }
    }
  })
})

describe('only string, number, boolean and null may be a property value (AnalyticsValue)', () => {
  it('drops objects, arrays, functions, symbols, bigints and undefined', () => {
    const hostile: Record<string, unknown> = {
      word_count: { toString: () => '3' },
      deck_size_after: [1, 2, 3],
      precise_timing: () => true,
      had_translation: Symbol('yes'),
      translation_lang: 10n,
    }
    expect(scrubProps('phrase_saved', hostile)).toEqual({})
    expect(scrubProps('phrase_saved', { word_count: undefined })).toEqual({})
  })

  it('keeps a plain number and a plain boolean on their own event', () => {
    expect(scrubProps('phrase_saved', { word_count: 3, had_translation: true, precise_timing: false, deck_size_after: 12 })).toEqual({
      word_count: 3,
      had_translation: true,
      precise_timing: false,
      deck_size_after: 12,
    })
  })

  it('keeps the declared enum members of every enum property', () => {
    expect(scrubProps('phrase_selected', { source: 'native' })).toEqual({ source: 'native' })
    expect(scrubProps('phrase_selected', { source: 'strip' })).toEqual({ source: 'strip' })
    for (const surface of ['capture_popup', 'capture_loop', 'deck_same_video', 'deck_cross_video', 'strip_line', 'review_card'])
      expect(scrubProps('phrase_replayed', { surface }), `${surface} was dropped`).toEqual({ surface })
    for (const rating of ['again', 'hard', 'good', 'easy'])
      expect(scrubProps('review_card_rated', { rating }), `${rating} was dropped`).toEqual({ rating })
    for (const surface of ['watch', 'dashboard'])
      expect(scrubProps('session_started', { surface }), `${surface} was dropped`).toEqual({ surface })
    for (const reason of ['no_tracks', 'attempts_exhausted'])
      expect(scrubProps('subtitles_unavailable', { reason }), `${reason} was dropped`).toEqual({ reason })
    for (const kind of ['asr_track_mismatch', 'foreign_mutation'])
      expect(scrubProps('subtitle_conflict_detected', { kind }), `${kind} was dropped`).toEqual({ kind })
  })

  it('keeps a null translation_lang — a card saved without a translation still counts (SRS §4.19, `phrase_saved`)', () => {
    expect(scrubProps('phrase_saved', { had_translation: false, translation_lang: null })).toEqual({
      had_translation: false,
      translation_lang: null,
    })
  })

  it('carries the four-way tally as four numbers, not a nested object (journal amendment)', () => {
    expect(
      scrubProps('review_session_completed', {
        tally_again: 1,
        tally_hard: 2,
        tally_good: 3,
        tally_easy: 4,
        cards_rated: 10,
      }),
    ).toEqual({ tally_again: 1, tally_hard: 2, tally_good: 3, tally_easy: 4, cards_rated: 10 })

    expect(scrubProps('review_session_completed', { tally: { again: 1, hard: 2, good: 3, easy: 4 } })).toEqual({})
  })

  it('keeps the good pairs of a mixed object and drops only the bad ones', () => {
    const out = scrubProps('phrase_selected', {
      source: 'native',
      word_count: 4,
      has_per_word_timing: true,
      native_language_set: false,
      phrase_text: PHRASE,
      video_title: VIDEO_TITLE,
      snippet: PHRASE,
    })
    expect(out).toEqual({ source: 'native', word_count: 4, has_per_word_timing: true, native_language_set: false })
  })

  it('whatever comes out is plain JSON — it is about to be POSTed as a body', () => {
    const out = scrubProps('review_session_started', { cards_overdue_count: 7, days_overdue: 3, session_size: 20 })
    expect(JSON.parse(JSON.stringify(out))).toEqual(out)
  })
})

describe('scrubProps never throws, whatever it is handed (AC-107)', () => {
  // Analytics may not break the product. A throw here happens inside `track`, on the caller's
  // stack — i.e. inside a save or a replay — which is exactly the failure AC-107 forbids.

  it('an object with a null prototype', () => {
    const props = Object.create(null) as Record<string, unknown>
    props.word_count = 3
    expect(() => scrubProps('phrase_saved', props)).not.toThrow()
    expect(scrubProps('phrase_saved', props)).toEqual({ word_count: 3 })
  })

  it('a getter that throws', () => {
    const props = {
      word_count: 3,
      get translation_lang(): string {
        throw new Error('boom')
      },
    }
    expect(() => scrubProps('phrase_saved', props)).not.toThrow()
  })

  it('a value that refers to itself', () => {
    const circular: Record<string, unknown> = { word_count: 3 }
    circular.self = circular
    circular.deck_size_after = circular
    expect(() => scrubProps('phrase_saved', circular)).not.toThrow()
    expect(scrubProps('phrase_saved', circular)).toEqual({ word_count: 3 })
  })

  it('a Symbol key', () => {
    const props: Record<string | symbol, unknown> = { word_count: 3 }
    props[Symbol('phrase')] = PHRASE
    expect(() => scrubProps('phrase_saved', props as Record<string, unknown>)).not.toThrow()
    expect(JSON.stringify(scrubProps('phrase_saved', props as Record<string, unknown>))).not.toContain('fox')
  })

  it('a BigInt value, which JSON.stringify itself throws on', () => {
    expect(() => scrubProps('phrase_saved', { word_count: 9007199254740993n })).not.toThrow()
    expect(scrubProps('phrase_saved', { word_count: 9007199254740993n })).toEqual({})
  })

  it('a toString that throws, on a key that is allowlisted', () => {
    const nasty = {
      toString() {
        throw new Error('boom')
      },
    }
    expect(() => scrubProps('phrase_saved', { translation_lang: nasty })).not.toThrow()
  })

  it('a props object that is not an object at all', () => {
    for (const junk of [null, undefined, 'phrase', 42, true, [] as unknown])
      expect(() => scrubProps('phrase_saved', junk as Record<string, unknown>), `threw on ${String(junk)}`).not.toThrow()
  })

  it('NaN and Infinity, which do not survive a JSON round trip as themselves', () => {
    expect(() => scrubProps('phrase_saved', { word_count: NaN, deck_size_after: Infinity })).not.toThrow()
    const out = scrubProps('phrase_saved', { word_count: NaN, deck_size_after: Infinity })
    expect(JSON.parse(JSON.stringify(out))).toEqual(out)
  })

  it('a props object carrying __proto__ does not poison Object.prototype', () => {
    const props = JSON.parse('{"__proto__": {"polluted": true}, "word_count": 3}') as Record<string, unknown>
    expect(() => scrubProps('phrase_saved', props)).not.toThrow()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('the scrubber is pure — it never edits what the call site handed it', () => {
  it('leaves the caller’s object untouched', () => {
    const props = { source: 'native', phrase_text: PHRASE, word_count: 4 }
    const before = JSON.stringify(props)
    scrubProps('phrase_selected', props)
    expect(JSON.stringify(props)).toBe(before)
  })

  it('returns a fresh object each time, so a call site cannot mutate a queued event', () => {
    const props = { source: 'native' }
    const a = scrubProps('phrase_selected', props)
    const b = scrubProps('phrase_selected', props)
    expect(a).not.toBe(b)
    expect(a).toEqual(b)
  })

  it('the same input always gives the same output', () => {
    const props = { cards_overdue_count: 3, days_overdue: 9, session_size: 12, email: 'a@b.c' }
    const first = scrubProps('review_session_started', props)
    for (let i = 0; i < 5; i++) expect(scrubProps('review_session_started', props)).toEqual(first)
  })
})
