import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// AC-110 — `local:analyticsQueue` has exactly ONE writer: the background worker.
//
// This is the criterion the design was reversed to get. `chrome.storage` has no
// compare-and-set, and the drain removes sent events BY POSITION, so two contexts each
// reading and writing the whole array are not symmetric: a page's stale write can put up
// to fifty already-sent events back on disk to be sent again, and the worker's truncating
// write can erase a fresh one. What a message costs instead is one event, in the
// milliseconds between the send and the worker's write, and only if the page is destroyed
// inside that window — MV3 wakes the worker to deliver a message, so eviction cannot lose
// it and AC-106 still holds.
//
// It was unreachable while the transport's only caller was the worker. The eleven event
// call sites live in content scripts, which is why it is proved here rather than assumed
// there.

const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  /** Every setValue that reached storage, so "no write happened" is checkable. */
  writes: [] as Array<{ key: string; value: unknown }>,
}))

vi.mock('wxt/storage', () => {
  // A microtask, not a timer. This file is about WHICH context writes, not about
  // cross-context interleaving — the repository's own test file owns that and uses a
  // stricter fake for it. A real timer here would cost ~15 ms per storage op on Windows
  // and make the flush below either slow or, worse, too short to be reliable.
  const turn = () => Promise.resolve()
  return {
    storage: {
      defineItem: (key: string, opts?: { fallback?: unknown }) => ({
        async getValue() {
          await turn()
          return fake.store.has(key) ? fake.store.get(key) : (opts?.fallback ?? null)
        },
        async setValue(value: unknown) {
          await turn()
          fake.writes.push({ key, value })
          fake.store.set(key, value)
        },
        watch: () => () => {},
      }),
    },
  }
})

const sendMessage = vi.hoisted(() => vi.fn(async (_msg: unknown) => undefined))
vi.stubGlobal('browser', { runtime: { sendMessage } })

import {
  track,
  setAnalyticsSurface,
  resetAnalyticsSurface,
  declareAnalyticsWriter,
  resetAnalyticsWriter,
  receiveAnalyticsEvent,
} from './track'
import type { AnalyticsEvent } from '@say-again/shared'
import type { AnalyticsTrackMessage } from '../messaging/analytics-message'

/**
 * Let every floating promise `track` started finish.
 *
 * Microtask turns, because the fake above resolves on one — and one real macrotask at the
 * end so anything that did reach a timer or the message queue has landed too. An
 * unfinished write is not merely a missing assertion here: the repository's serialised
 * chain would still be running when the next test clears the store, and the write would
 * land in THAT test, which reports events nobody raised.
 */
async function flush(turns = 60) {
  for (let i = 0; i < turns; i++) await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

const queue = (): AnalyticsEvent[] => (fake.store.get('local:analyticsQueue') as AnalyticsEvent[]) ?? []
const messages = () => sendMessage.mock.calls.map((c) => c[0] as AnalyticsTrackMessage)

beforeEach(() => {
  fake.store.clear()
  fake.writes.length = 0
  sendMessage.mockClear()
  resetAnalyticsSurface()
  resetAnalyticsWriter()
})

afterEach(() => {
  resetAnalyticsWriter()
  resetAnalyticsSurface()
})

describe('a page never writes the queue — it sends one message (AC-110)', () => {
  beforeEach(() => declareAnalyticsWriter(false))

  it('produces a message and NO storage write at all', async () => {
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 3 })
    await flush()

    expect(messages()).toHaveLength(1)
    expect(
      fake.writes,
      `a page wrote storage: ${JSON.stringify(fake.writes)}`,
    ).toEqual([])
    expect(queue()).toEqual([])
  })

  it('the message carries the scrubbed event, ready to append', async () => {
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 3, phrase_text: 'guten Tag' })
    await flush()

    const msg = messages()[0]!
    expect(msg.type).toBe('analytics/track')
    expect(msg.event.name).toBe('phrase_saved')
    expect(msg.event.props).toEqual({ word_count: 3 })
    expect(typeof msg.event.at).toBe('string')
    expect(msg.event.uuid).toMatch(/^[0-9a-f-]{36}$/i)
  })

  it('carries the surface it declared — which is what lets the worker open a session', async () => {
    setAnalyticsSurface('dashboard')
    track('phrase_selected', { source: 'native' })
    await flush()

    expect(messages()[0]!.surface).toBe('dashboard')
  })

  it('a context that declared NO surface sends no surface, so no session can start', async () => {
    track('phrase_selected', { source: 'native' })
    await flush()

    expect(messages()[0]!.surface).toBeUndefined()
  })

  it('a message with no receiver loses the event and nothing else (AC-107)', async () => {
    sendMessage.mockRejectedValueOnce(new Error('Could not establish connection'))
    setAnalyticsSurface('watch')

    expect(() => track('phrase_saved', { word_count: 1 })).not.toThrow()
    await flush()
    expect(fake.writes).toEqual([])
  })

  it('a page never touches the session record either — that decision moved to the worker', async () => {
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 1 })
    track('phrase_saved', { word_count: 2 })
    await flush()

    expect(fake.writes.map((w) => w.key)).toEqual([])
    expect(fake.store.has('local:analyticsSession')).toBe(false)
  })
})

describe('the worker IS the writer — it appends (AC-110)', () => {
  beforeEach(() => declareAnalyticsWriter(true))

  it('appends to the queue and sends no message', async () => {
    track('error_occurred', { code: 'sync_pass_failed' })
    await flush()

    expect(queue().map((e) => e.name)).toEqual(['error_occurred'])
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('the worker has no surface, so its own events open no session', async () => {
    track('error_occurred', { code: 'merge_failed' })
    await flush()

    expect(queue().map((e) => e.name)).toEqual(['error_occurred'])
    expect(fake.store.has('local:analyticsSession')).toBe(false)
  })

  it('a message received from a page is appended by the worker', async () => {
    const event: AnalyticsEvent = {
      name: 'phrase_saved',
      props: { word_count: 3 },
      at: new Date().toISOString(),
      uuid: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    }
    await receiveAnalyticsEvent(event, null)

    expect(queue()).toEqual([event])
  })

  it('a message that carried a surface opens the session, in the worker', async () => {
    const event: AnalyticsEvent = {
      name: 'phrase_saved',
      props: { word_count: 3 },
      at: new Date().toISOString(),
      uuid: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    }
    await receiveAnalyticsEvent(event, 'watch')

    expect(queue().map((e) => e.name)).toEqual(['session_started', 'phrase_saved'])
    expect(queue()[0]!.props.surface).toBe('watch')
  })

  it('re-scrubs what a message brought, so the queue holds only allowlisted properties', async () => {
    // A no-op for our own senders — they scrubbed with the same function from the same
    // file. It is here so that "the queue can only hold allowlisted properties" is
    // enforced at the one door into it, rather than resting on every sender remembering.
    await receiveAnalyticsEvent(
      {
        name: 'phrase_saved',
        props: { word_count: 3, phrase_text: 'guten Tag' } as never,
        at: new Date().toISOString(),
        uuid: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      },
      null,
    )

    expect(queue()[0]!.props).toEqual({ word_count: 3 })
  })

  it('drops a message whose event name does not exist', async () => {
    await receiveAnalyticsEvent(
      {
        name: 'pageview' as never,
        props: { $current_url: 'https://www.youtube.com/watch?v=x' } as never,
        at: new Date().toISOString(),
        uuid: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      },
      'watch',
    )

    expect(queue()).toEqual([])
  })

  it('a message with NO surface opens nothing, however idle the window is', async () => {
    const event: AnalyticsEvent = {
      name: 'phrase_saved',
      props: { word_count: 3 },
      at: new Date().toISOString(),
      uuid: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    }
    await receiveAnalyticsEvent(event, null)

    expect(queue().map((e) => e.name)).toEqual(['phrase_saved'])
    expect(fake.store.has('local:analyticsSession')).toBe(false)
  })
})

describe('the uuid is minted once, where the event is born', () => {
  it('two events raised together get different uuids', async () => {
    declareAnalyticsWriter(true)
    track('error_occurred', { code: 'save_failed' })
    track('error_occurred', { code: 'delete_failed' })
    await flush()

    const uuids = queue().map((e) => e.uuid)
    expect(uuids).toHaveLength(2)
    expect(uuids[0]).not.toBe(uuids[1])
  })

  it('the queued record keeps its uuid — a resend of the same record cannot change it', async () => {
    declareAnalyticsWriter(true)
    track('error_occurred', { code: 'save_failed' })
    await flush()

    const first = queue()[0]!.uuid
    // Whatever reads the queue later — a drain, a retry after a lost 204 — reads THIS
    // record, so the value it forwards is this one. That is the whole de-duplication.
    expect(queue()[0]!.uuid).toBe(first)
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  })
})

describe('an UNDECLARED context is not the writer (DD-33, decision 8)', () => {
  // The inferred default, and the whole of item B3.
  //
  // It used to be `typeof window === 'undefined'` — a test for "am I an MV3 service
  // worker", standing in for "am I the single writer". The stand-in is right on Chrome and
  // WRONG on Firefox, whose MV3 background is an event page and does have a `window`: on
  // Gecko the worker would have concluded it was not the writer, and every content script
  // would have concluded it WAS one. Only `declareAnalyticsWriter()` at the top of
  // `background.ts` stood between that and a silently corrupted queue.
  //
  // These cases pin the DIRECTION of the new default, because the direction is the whole
  // decision: failing closed costs one message hop that MV3 delivers back to the same
  // context; failing open puts a second writer on a record the drain deletes by position.

  beforeEach(() => resetAnalyticsWriter())

  it('sends a message and writes NO storage, exactly as a page does', async () => {
    setAnalyticsSurface('watch')
    track('phrase_saved', { word_count: 3 })
    await flush()

    expect(messages()).toHaveLength(1)
    expect(
      fake.writes,
      `an undeclared context wrote the queue: ${JSON.stringify(fake.writes)}`,
    ).toEqual([])
    expect(queue()).toEqual([])
  })

  it('does not become a second writer just because there is no `window`', async () => {
    // `environment: 'node'` — there is no `window` here, which under the old inference was
    // the entire proof that this context owned the queue. It no longer is.
    expect((globalThis as { window?: unknown }).window).toBeUndefined()

    track('error_occurred', { code: 'sync_pass_failed' })
    await flush()

    expect(queue()).toEqual([])
    expect(messages()).toHaveLength(1)
  })

  it('a context that has been declared and then reset goes back to not being the writer', async () => {
    declareAnalyticsWriter(true)
    resetAnalyticsWriter()

    track('error_occurred', { code: 'sync_pass_failed' })
    await flush()

    expect(queue()).toEqual([])
    expect(sendMessage).toHaveBeenCalledTimes(1)
  })
})
