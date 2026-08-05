import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// `track` — the one seam every call site uses (DD-32). Everything AC-102 promises has to hold
// HERE, because this is the last place a call site's props exist before they become durable.
//
// Written from AC-101, AC-102, AC-106, AC-107 and SRS §4.19, plus the published signature
// of the seam. `track.ts` has not been read.
//
// Everything is driven through the real repositories against a fake `wxt/storage`, so what is
// asserted is what actually reaches disk — not what `track` was seen to call.

const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  opts: new Map<string, Record<string, unknown> | undefined>(),
  failWrites: false,
  failReads: false,
}))

vi.mock('wxt/storage', () => {
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

  // WXT's own semantics, and the fidelity that matters here: a missing item and a stored
  // `null` both resolve to the item's declared fallback — which for the queue is `[]`.
  const read = async (key: string) => {
    await turn()
    if (fake.failReads) throw new Error('storage read failed')
    const opts = fake.opts.get(key)
    return fake.store.get(key) ?? opts?.fallback ?? opts?.defaultValue ?? null
  }

  const write = async (key: string, value: unknown) => {
    await turn()
    if (fake.failWrites) throw new Error('QuotaExceededError')
    fake.store.set(key, value)
  }

  const note = (key: string, opts?: Record<string, unknown>) => {
    if (opts) fake.opts.set(key, opts)
  }

  return {
    storage: {
      defineItem: (key: string, opts?: Record<string, unknown>) => {
        note(key, opts)
        return {
          getValue: () => read(key),
          setValue: (v: unknown) => write(key, v),
          removeValue: () => write(key, null),
          watch: () => () => {},
        }
      },
      getItem: (key: string, opts?: Record<string, unknown>) => {
        note(key, opts)
        return read(key)
      },
      setItem: (key: string, value: unknown) => write(key, value),
      removeItem: (key: string) => write(key, null),
      watch: () => () => {},
    },
  }
})

import {
  track,
  trackError,
  setAnalyticsSurface,
  resetAnalyticsSurface,
  resetErrorBudget,
  ERROR_EVENTS_PER_CODE,
  declareAnalyticsWriter,
  resetAnalyticsWriter,
} from './track'
import type { AnalyticsEvent, AnalyticsEventName } from '@say-again/shared'

/**
 * Let every floating promise `track` started finish writing.
 *
 * `setImmediate`, not `setTimeout(…, 0)`: on Windows the timer floor is around fifteen
 * milliseconds, so sixty timer turns is a second of wall clock and a handful of these runs
 * past vitest's default timeout. That is not merely slow — a test abandoned mid-write leaves
 * the repository's serialised chain still running, and it then writes into the NEXT test's
 * freshly cleared store, so one slow case makes the rest of the file report events nobody
 * raised. `setImmediate` still yields the event loop, so every concurrency case below still
 * spans a real turn.
 */
async function flush(turns = 60) {
  for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve))
}

const queue = (): AnalyticsEvent[] => (fake.store.get('local:analyticsQueue') as AnalyticsEvent[] | undefined) ?? []
const names = () => queue().map((e) => e.name)

const PHRASE = 'the quick brown fox jumps over the lazy dog'
const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'

let rejections: unknown[] = []
const onRejection = (reason: unknown) => rejections.push(reason)

beforeEach(() => {
  fake.store.clear()
  fake.failWrites = false
  fake.failReads = false
  rejections = []
  resetAnalyticsSurface()
  resetErrorBudget()
  // Every case in this file asserts what reaches the QUEUE, which is the writer's side of
  // the split — so this file describes the worker, and now says so.
  //
  // It used to be silent about it and get the same result by accident: `isWriterContext()`
  // inferred the writer from `typeof window === 'undefined'`, which is true under
  // `environment: 'node'`. That inference was inverted (DD-33, decision 8) because it is a
  // test for "MV3 service worker" and a Firefox MV3 background is an event page WITH a
  // `window` — so it was wrong on an entire browser. Which context a spec is describing is
  // now stated here rather than inherited from the test environment.
  declareAnalyticsWriter(true)
  process.on('unhandledRejection', onRejection)
})

afterEach(() => {
  resetAnalyticsWriter()
  process.off('unhandledRejection', onRejection)
})

describe('track is fire and forget — it returns nothing and waits for nothing (AC-107)', () => {
  it('returns undefined, synchronously', () => {
    setAnalyticsSurface('watch')
    expect(track('phrase_saved', { word_count: 3 })).toBeUndefined()
  })

  it('has not touched storage by the time it returns', () => {
    // A save must not wait on a metric. If `track` wrote synchronously — or if a call site
    // could await it — a slow storage write would sit in the middle of saving a card.
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 3 })
    expect(fake.store.get('local:analyticsQueue')).toBeUndefined()
  })

  it('the event has landed once the turn is over', async () => {
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 3 })
    await flush()
    expect(names()).toContain('phrase_saved')
  })
})

describe('what lands is the scrubbed event and nothing more (AC-102)', () => {
  beforeEach(() => setAnalyticsSurface('watch'))

  it('keeps the allowlisted props of the event', async () => {
    track('phrase_saved', {
      word_count: 4,
      had_translation: true,
      translation_lang: 'ru',
      precise_timing: false,
      deck_size_after: 12,
    })
    await flush()
    const saved = queue().find((e) => e.name === 'phrase_saved')
    expect(saved?.props).toEqual({
      word_count: 4,
      had_translation: true,
      translation_lang: 'ru',
      precise_timing: false,
      deck_size_after: 12,
    })
  })

  it('a call site that passes a phrase, a title and a URL sends none of them', async () => {
    track('phrase_saved', {
      word_count: 4,
      phrase_text: PHRASE,
      video_title: 'Learn English with TED',
      video_url: VIDEO_URL,
      translation: 'быстрая коричневая лиса',
      snippet: PHRASE,
      text: PHRASE,
      phrase: PHRASE,
    })
    await flush()

    const blob = JSON.stringify(queue())
    expect(blob, 'a phrase reached the queue').not.toContain('quick brown fox')
    expect(blob, 'a video URL reached the queue').not.toContain('youtube.com')
    expect(blob).not.toContain('TED')
    expect(blob).not.toContain('лиса')
    expect(queue().find((e) => e.name === 'phrase_saved')?.props).toEqual({ word_count: 4 })
  })

  it('a call site that passes an account sends none of it', async () => {
    track('phrase_saved', {
      word_count: 1,
      email: 'flsfedorovlev@gmail.com',
      user_id: '3f1a0000-0000-4000-8000-000000000001',
      access_token: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
    })
    await flush()
    const blob = JSON.stringify(queue())
    expect(blob).not.toContain('gmail')
    expect(blob).not.toContain('eyJ')
    expect(blob).not.toContain('3f1a0000')
  })

  it('an Error handed to a call site never reaches the queue', async () => {
    track('error_occurred', { code: new Error(`failed at ${VIDEO_URL}`) as unknown as string })
    await flush()
    expect(JSON.stringify(queue())).not.toContain('youtube.com')
  })

  it('a call site that passes nothing sends an event with no props', async () => {
    track('review_session_abandoned')
    await flush()
    const ev = queue().find((e) => e.name === 'review_session_abandoned')
    expect(ev).toBeDefined()
    expect(ev?.props).toEqual({})
  })

  it('stamps a client clock in ISO form, so an event queued before an eviction lands right', async () => {
    const before = Date.now()
    track('phrase_selected', { source: 'native' })
    await flush()
    const ev = queue().find((e) => e.name === 'phrase_selected')
    expect(typeof ev?.at).toBe('string')
    expect(ev?.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    const at = Date.parse(ev!.at)
    expect(at).toBeGreaterThanOrEqual(before)
    expect(at).toBeLessThanOrEqual(Date.now())
  })

  it('what lands is plain JSON — it is about to become a request body', async () => {
    track('review_session_completed', { tally_again: 1, tally_hard: 0, tally_good: 2, tally_easy: 1, cards_rated: 4 })
    await flush()
    expect(JSON.parse(JSON.stringify(queue()))).toEqual(queue())
  })

  it('an event name nobody declared never reaches the queue (AC-101)', async () => {
    track('pageview' as AnalyticsEventName, { $current_url: VIDEO_URL })
    track('$autocapture' as AnalyticsEventName, { text: PHRASE })
    await flush()
    expect(names().filter((n) => n !== 'session_started')).toEqual([])
    expect(JSON.stringify(queue())).not.toContain('youtube.com')
  })
})

describe('only a context that declared a surface may open a session (DD-32, SRS §4.19)', () => {
  it('a watch page’s first event opens a session ahead of it', async () => {
    setAnalyticsSurface('watch')
    track('phrase_selected', { source: 'native' })
    await flush()
    expect(names()).toEqual(['session_started', 'phrase_selected'])
  })

  it('the session says which surface it was and how long since install', async () => {
    setAnalyticsSurface('dashboard')
    track('review_session_started', { cards_overdue_count: 3, days_overdue: 2, session_size: 10 })
    await flush()
    const started = queue().find((e) => e.name === 'session_started')
    expect(started?.props.surface).toBe('dashboard')
    expect(started?.props.days_since_install).toBe(0)
  })

  it('a second event in the same half-hour does not open another', async () => {
    setAnalyticsSurface('watch')
    track('phrase_selected', { source: 'native' })
    await flush()
    track('phrase_saved', { word_count: 2 })
    await flush()
    expect(names().filter((n) => n === 'session_started')).toHaveLength(1)
  })

  it('ten events from one evening open one session, not ten (SRS §4.19, `session_started`)', async () => {
    setAnalyticsSurface('watch')
    for (let i = 0; i < 10; i++) {
      track('phrase_replayed', { surface: 'capture_popup' })
      await flush()
    }
    expect(names().filter((n) => n === 'session_started')).toHaveLength(1)
    expect(names().filter((n) => n === 'phrase_replayed')).toHaveLength(10)
  })

  it('the background worker never opens a session — a failed sync is not a person (DD-32)', async () => {
    // This is what `setAnalyticsSurface` is FOR. Without the gate, a sync pass failing at
    // three in the morning raises `error_occurred`, which stamps activity and opens a
    // session — and every retention number in the dataset counts a machine, not a person.
    trackError('sync_pass_failed')
    track('error_occurred', { code: 'merge_failed' })
    await flush()
    expect(names()).not.toContain('session_started')
  })

  it('the worker’s own event still lands — the gate suppresses the session, not the event', async () => {
    trackError('sync_pass_failed')
    await flush()
    expect(names()).toEqual(['error_occurred'])
  })

  it('the worker does not stamp activity at all, so a real session is not suppressed by it', async () => {
    // If the worker stamped `lastActivityAt`, a background failure at 03:00 would leave the
    // window fresh and the person's first real action at 03:20 would open no session at all.
    trackError('sync_pass_failed')
    await flush()
    expect(fake.store.get('local:analyticsSession') ?? null).toBeNull()
  })

  it('a surface declared after the worker’s event still opens a session on the next one', async () => {
    trackError('sync_pass_failed')
    await flush()
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 1 })
    await flush()
    expect(names()).toEqual(['error_occurred', 'session_started', 'phrase_saved'])
  })
})

describe('analytics can never break the product (AC-107)', () => {
  it('does not throw when the queue cannot be written', () => {
    setAnalyticsSurface('watch')
    fake.failWrites = true
    expect(() => track('phrase_saved', { word_count: 1 })).not.toThrow()
  })

  it('leaves no unhandled rejection behind when storage fails', async () => {
    // A rejected floating promise in an MV3 worker is a red error in the console at best and
    // a terminated worker at worst — and the save that raised the event is what dies with it.
    setAnalyticsSurface('watch')
    fake.failWrites = true
    track('phrase_saved', { word_count: 1 })
    await flush()
    expect(rejections, `unhandled rejection: ${String(rejections[0])}`).toEqual([])
  })

  it('does not throw when the queue cannot be read', async () => {
    setAnalyticsSurface('watch')
    fake.failReads = true
    expect(() => track('phrase_saved', { word_count: 1 })).not.toThrow()
    await flush()
    expect(rejections).toEqual([])
  })

  it('a storage failure does not stop the next event once storage recovers', async () => {
    setAnalyticsSurface('watch')
    fake.failWrites = true
    track('phrase_saved', { word_count: 1 })
    await flush()
    fake.failWrites = false
    track('phrase_saved', { word_count: 2 })
    await flush()
    expect(names()).toContain('phrase_saved')
  })

  it('does not throw on hostile props', () => {
    setAnalyticsSurface('watch')
    const circular: Record<string, unknown> = { word_count: 1 }
    circular.self = circular
    expect(() => track('phrase_saved', circular)).not.toThrow()
    expect(() => track('phrase_saved', { word_count: 1n })).not.toThrow()
    expect(() =>
      track('phrase_saved', {
        get word_count(): number {
          throw new Error('boom')
        },
      }),
    ).not.toThrow()
  })

  it('a hundred events in a burst neither throw nor leave a rejection', async () => {
    setAnalyticsSurface('watch')
    expect(() => {
      for (let i = 0; i < 100; i++) track('phrase_replayed', { surface: 'strip_line' })
    }).not.toThrow()
    await flush(200)
    expect(rejections).toEqual([])
  })

  it('the queue never grows past its bound, however many events a burst raises (AC-106)', async () => {
    setAnalyticsSurface('watch')
    for (let i = 0; i < 400; i++) {
      track('phrase_replayed', { surface: 'strip_line' })
      await flush(4)
    }
    await flush(200)
    expect(queue().length).toBeLessThanOrEqual(200)
  })
})

describe('trackError carries a code and nothing else (AC-102, SRS §4.19)', () => {
  it('raises error_occurred with just the code', async () => {
    trackError('ui_mount_failed')
    await flush()
    const ev = queue().find((e) => e.name === 'error_occurred')
    expect(ev?.props).toEqual({ code: 'ui_mount_failed' })
  })

  it('a code that is not on the closed list never reaches the queue as text', async () => {
    trackError('QuotaExceededError while saving card 7f3a' as never)
    await flush()
    expect(JSON.stringify(queue())).not.toContain('7f3a')
    expect(JSON.stringify(queue())).not.toContain('QuotaExceeded')
  })

  it('the same failure repeating in a loop cannot fill the queue (AC-107)', async () => {
    // The failure this closes: a broken build raises `ui_mount_failed` on every navigation,
    // and 200 copies of one code push every other event out of a bounded queue — so the one
    // dataset that would show what else broke contains nothing but the loop.
    for (let i = 0; i < ERROR_EVENTS_PER_CODE + 20; i++) {
      trackError('ui_mount_failed')
      await flush(4)
    }
    await flush(60)
    expect(names().filter((n) => n === 'error_occurred').length).toBeLessThanOrEqual(ERROR_EVENTS_PER_CODE)
  })

  it('one code exhausting its budget does not silence a different code', async () => {
    for (let i = 0; i < ERROR_EVENTS_PER_CODE + 5; i++) {
      trackError('ui_mount_failed')
      await flush(4)
    }
    trackError('save_failed')
    await flush(60)
    expect(queue().some((e) => e.name === 'error_occurred' && e.props.code === 'save_failed')).toBe(true)
  })
})
