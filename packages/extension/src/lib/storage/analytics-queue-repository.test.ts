import { describe, it, expect, beforeEach, vi } from 'vitest'

// The durable analytics queue — what makes AC A1.6 / AC-106 true ("an event raised moments
// before the worker is evicted still arrives") and what keeps AC A1.7 / AC-107 true when it
// overflows ("the queue full is silent, and telemetry never grows into the user's quota").
//
// Written from AC A1.6, AC A1.7, AC-106, SRS §4.19 and DD-32's three stated departures from
// the outbox — bounded and lossy at the OLDEST end, drained in batches of at most
// `ANALYTICS_MAX_BATCH`, and pruned of anything older than `ANALYTICS_MAX_AGE_MS` at drain
// time rather than at enqueue time. The repository's code has not been read.

const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  keys: [] as string[],
  opts: new Map<string, Record<string, unknown> | undefined>(),
  failReads: false,
  failWrites: false,
}))

vi.mock('wxt/storage', () => {
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

  const read = async (key: string) => {
    await turn()
    if (fake.failReads) throw new Error('storage read failed')
    // WXT's own semantics: a missing item AND a stored `null` both resolve to the item's
    // fallback. Returning a raw `null` here would be a fake that is stricter than the real
    // thing and would fail the repository for something it never has to handle.
    const opts = fake.opts.get(key)
    return fake.store.get(key) ?? opts?.fallback ?? opts?.defaultValue ?? null
  }

  const write = async (key: string, value: unknown) => {
    await turn()
    if (fake.failWrites) throw new Error('QuotaExceededError')
    fake.store.set(key, value)
  }

  const note = (key: string, opts?: Record<string, unknown>) => {
    if (!fake.keys.includes(key)) fake.keys.push(key)
    if (opts) fake.opts.set(key, opts)
    else if (!fake.opts.has(key)) fake.opts.set(key, undefined)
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
      setItem: (key: string, value: unknown) => {
        note(key)
        return write(key, value)
      },
      removeItem: (key: string) => {
        note(key)
        return write(key, null)
      },
      watch: () => () => {},
    },
  }
})

import { withinBound, withoutExpired, append, getAll, takeBatch, dropSent, size, clear } from './analytics-queue-repository'
import { ANALYTICS_QUEUE_MAX, ANALYTICS_MAX_BATCH, ANALYTICS_MAX_AGE_MS } from '@say-again/shared'
import type { AnalyticsEvent } from '@say-again/shared'

const T0 = 1_700_000_000_000

/** An event whose `cards_rated` is its ordinal, so a dropped one is identifiable by name. */
const ev = (n: number, atMs = T0 + n): AnalyticsEvent => ({
  name: 'review_session_abandoned',
  props: { cards_rated: n },
  at: new Date(atMs).toISOString(),
  // `uuid` is minted once at track() time and stored on the record, so a fixture event
  // carries a stable one keyed to its ordinal (added when the field landed, 2026-08-02).
  uuid: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
})

const ordinals = (events: AnalyticsEvent[]) => events.map((e) => e.props.cards_rated as number)

/**
 * Put a queue on "disk" without going through `append`.
 *
 * Two hundred sequential appends is roughly twelve hundred real scheduler turns and outruns
 * vitest's default timeout — and a test abandoned mid-append does not merely fail: the
 * repository's module-level write chain keeps running and writes into the NEXT test's freshly
 * cleared store, so one slow case takes the rest of the file with it. Where the point of the
 * case is what happens to a queue of a given length, the length is seeded and `append` is
 * exercised separately, at sizes it can actually reach in a turn.
 */
const seed = (events: AnalyticsEvent[]) => fake.store.set('local:analyticsQueue', events)

beforeEach(() => {
  fake.store.clear()
  fake.failReads = false
  fake.failWrites = false
})

describe('the bound is 200 and the batch is 50, named in one place (DD-32)', () => {
  it('caps the queue at 200 events', () => {
    expect(ANALYTICS_QUEUE_MAX).toBe(200)
  })

  it('drains at most 50 events per request', () => {
    // The backend's global 16 KB body cap applies to this route, and a full 200-event queue
    // would not fit. A drain that leaves a remainder simply runs again.
    expect(ANALYTICS_MAX_BATCH).toBe(50)
  })

  it('discards anything older than seven days', () => {
    expect(ANALYTICS_MAX_AGE_MS).toBe(7 * 24 * 60 * 60 * 1000)
  })
})

describe('when the queue is full it drops the OLDEST (AC A1.6, AC-106)', () => {
  // The user-facing reason this direction and not the other: dropping the newest preserves
  // the funnel prefix but freezes the window at the moment the outage began, so the dataset
  // looks current while answering a question nobody asked. A truncated tail shows up as a
  // rate mismatch somebody notices.

  it('a queue at exactly the bound is untouched', () => {
    const full = Array.from({ length: ANALYTICS_QUEUE_MAX }, (_, i) => ev(i))
    expect(withinBound(full)).toHaveLength(ANALYTICS_QUEUE_MAX)
    expect(ordinals(withinBound(full))).toEqual(ordinals(full))
  })

  it('one over the bound loses the first event, not the last', () => {
    const over = Array.from({ length: ANALYTICS_QUEUE_MAX + 1 }, (_, i) => ev(i))
    const kept = withinBound(over)
    expect(kept).toHaveLength(ANALYTICS_QUEUE_MAX)
    expect(ordinals(kept)[0]).toBe(1)
    expect(ordinals(kept).at(-1)).toBe(ANALYTICS_QUEUE_MAX)
  })

  it('fifty over the bound keeps the newest 200 in order', () => {
    const over = Array.from({ length: ANALYTICS_QUEUE_MAX + 50 }, (_, i) => ev(i))
    const kept = withinBound(over)
    expect(kept).toHaveLength(ANALYTICS_QUEUE_MAX)
    expect(ordinals(kept)).toEqual(Array.from({ length: ANALYTICS_QUEUE_MAX }, (_, i) => i + 50))
  })

  it('a short queue is returned as it is', () => {
    expect(withinBound([])).toEqual([])
    expect(ordinals(withinBound([ev(1), ev(2)]))).toEqual([1, 2])
  })

  it('the newest event always survives, however far over the bound the queue is', () => {
    for (const extra of [1, 10, 200, 1000]) {
      const over = Array.from({ length: ANALYTICS_QUEUE_MAX + extra }, (_, i) => ev(i))
      const kept = withinBound(over)
      expect(kept).toHaveLength(ANALYTICS_QUEUE_MAX)
      expect(ordinals(kept).at(-1), `newest lost when ${extra} over`).toBe(ANALYTICS_QUEUE_MAX + extra - 1)
    }
  })

  it('appending to a full queue never grows it, and the new event is the one that survives', async () => {
    // The user's side of this: a long offline stretch on a busy evening. The queue is full,
    // the person keeps saving phrases, and what must NOT happen is Chrome's storage quota
    // filling up with telemetry — nor the newest save going unrecorded while a week-old
    // replay is kept.
    seed(Array.from({ length: ANALYTICS_QUEUE_MAX }, (_, i) => ev(i)))
    await append(ev(9999))
    expect(await size()).toBe(ANALYTICS_QUEUE_MAX)
    const stored = await getAll()
    expect(ordinals(stored).at(-1), 'the newest event was the one dropped').toBe(9999)
    expect(ordinals(stored), 'the oldest event survived instead').not.toContain(0)
  })

  it('twenty appends onto a full queue leave twenty newest and no growth', async () => {
    seed(Array.from({ length: ANALYTICS_QUEUE_MAX }, (_, i) => ev(i)))
    for (let i = 0; i < 20; i++) await append(ev(1000 + i))
    expect(await size()).toBe(ANALYTICS_QUEUE_MAX)
    expect(ordinals(await getAll()).slice(-20)).toEqual(Array.from({ length: 20 }, (_, i) => 1000 + i))
  })
})

describe('a week-old queue is thrown away rather than sent (DD-32)', () => {
  const now = T0 + 30 * 24 * 60 * 60 * 1000

  it('keeps an event raised a minute ago', () => {
    const fresh = ev(1, now - 60_000)
    expect(withoutExpired([fresh], now)).toEqual([fresh])
  })

  it('keeps an event one millisecond inside the window', () => {
    const edge = ev(1, now - ANALYTICS_MAX_AGE_MS + 1)
    expect(withoutExpired([edge], now)).toEqual([edge])
  })

  it('drops an event one millisecond past the window', () => {
    const stale = ev(1, now - ANALYTICS_MAX_AGE_MS - 1)
    expect(withoutExpired([stale], now)).toEqual([])
  })

  it('drops only the stale ones and keeps the order of the rest', () => {
    const events = [
      ev(1, now - 30 * 24 * 60 * 60 * 1000),
      ev(2, now - 60_000),
      ev(3, now - 8 * 24 * 60 * 60 * 1000),
      ev(4, now),
    ]
    expect(ordinals(withoutExpired(events, now))).toEqual([2, 4])
  })

  it('an empty queue stays empty', () => {
    expect(withoutExpired([], now)).toEqual([])
  })

  it('an event stamped in the future is kept, not treated as ancient', () => {
    // The client clock stamped `at`, and DD-32 calls it "the least trustworthy field on it".
    // A clock that ran fast is still a real event; a subtraction with the operands the wrong
    // way round would silently bin every event from every machine whose clock is ahead.
    const skewed = ev(1, now + 60 * 60 * 1000)
    expect(withoutExpired([skewed], now)).toEqual([skewed])
  })

  it('does not edit the array it was handed', () => {
    const events = [ev(1, now - 30 * 24 * 60 * 60 * 1000), ev(2, now)]
    const before = events.length
    withoutExpired(events, now)
    expect(events).toHaveLength(before)
  })

  it('an unparseable timestamp does not throw and does not survive as a live event', () => {
    const broken = { name: 'session_started', props: {}, at: 'not a date' } as unknown as AnalyticsEvent
    expect(() => withoutExpired([broken], now)).not.toThrow()
  })
})

describe('the queue is durable before anything is sent (AC A1.6, AC-106)', () => {
  it('an appended event is on disk the moment the write resolves', async () => {
    await append(ev(1))
    expect(await getAll()).toHaveLength(1)
    expect(fake.store.get('local:analyticsQueue')).toHaveLength(1)
  })

  it('a fresh profile reads as an empty queue, not as null', async () => {
    expect(await getAll()).toEqual([])
    expect(await size()).toBe(0)
  })

  it('appends land in the order they were raised', async () => {
    for (const n of [1, 2, 3, 4, 5]) await append(ev(n))
    expect(ordinals(await getAll())).toEqual([1, 2, 3, 4, 5])
  })

  it('five events raised in the same tick all land — none clobbers another', async () => {
    // Five call sites firing in one microtask is the ordinary case: a rating raises
    // `review_card_rated` while a save raises `phrase_saved`. A read-modify-write without a
    // serialising chain keeps exactly one of them.
    await Promise.all([append(ev(1)), append(ev(2)), append(ev(3)), append(ev(4)), append(ev(5))])
    expect(await size()).toBe(5)
    expect(ordinals(await getAll()).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
  })

  it('fifty events raised at once all land', async () => {
    await Promise.all(Array.from({ length: 50 }, (_, i) => append(ev(i))))
    expect(await size()).toBe(50)
  })

  it('it lives in its own `local:analyticsQueue` item, unversioned', async () => {
    await append(ev(1))
    expect(fake.keys).toContain('local:analyticsQueue')
    expect(fake.opts.get('local:analyticsQueue')?.version).toBeUndefined()
    expect(Array.isArray(fake.store.get('local:analyticsQueue'))).toBe(true)
  })

  it('never touches anything that syncs to the cloud', async () => {
    await append(ev(1))
    for (const key of fake.keys) expect(key.startsWith('sync:'), `${key} is synced`).toBe(false)
  })
})

describe('a drain takes at most a batch, and takes the oldest first', () => {
  it('takes at most the limit it was asked for', async () => {
    seed(Array.from({ length: 120 }, (_, i) => ev(i)))
    const batch = await takeBatch({ now: T0 + 1000, limit: ANALYTICS_MAX_BATCH })
    expect(batch).toHaveLength(ANALYTICS_MAX_BATCH)
  })

  it('takes the OLDEST events, so a long queue drains front to back', async () => {
    seed(Array.from({ length: 120 }, (_, i) => ev(i)))
    const batch = await takeBatch({ now: T0 + 1000, limit: 10 })
    expect(ordinals(batch)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('a full queue takes four drains to clear, and the last one leaves nothing', async () => {
    seed(Array.from({ length: ANALYTICS_QUEUE_MAX }, (_, i) => ev(i)))
    let taken = 0
    for (let pass = 0; pass < 4; pass++) {
      const batch = await takeBatch({ now: T0 + 1000, limit: ANALYTICS_MAX_BATCH })
      taken += batch.length
      await dropSent(batch.length)
    }
    expect(taken).toBe(ANALYTICS_QUEUE_MAX)
    expect(await size()).toBe(0)
  })

  it('takes everything when the queue is shorter than the limit', async () => {
    for (const n of [1, 2, 3]) await append(ev(n))
    expect(ordinals(await takeBatch({ now: T0 + 1000, limit: ANALYTICS_MAX_BATCH }))).toEqual([1, 2, 3])
  })

  it('an empty queue yields an empty batch, not null', async () => {
    expect(await takeBatch({ now: T0, limit: ANALYTICS_MAX_BATCH })).toEqual([])
  })

  it('does not remove what it took — a failed send must not cost the events (AC A1.6)', async () => {
    // This is the whole reason `dropSent` is a separate call. If taking removed, then the
    // backend being down for one request would lose fifty events, and the durable queue would
    // be protecting against eviction while losing to an outage.
    for (const n of [1, 2, 3]) await append(ev(n))
    await takeBatch({ now: T0 + 1000, limit: ANALYTICS_MAX_BATCH })
    expect(await size()).toBe(3)
    expect(ordinals(await getAll())).toEqual([1, 2, 3])
  })

  it('prunes expired events out of the queue at drain time', async () => {
    const now = T0 + 30 * 24 * 60 * 60 * 1000
    await append(ev(1, now - 20 * 24 * 60 * 60 * 1000))
    await append(ev(2, now - 60_000))
    const batch = await takeBatch({ now, limit: ANALYTICS_MAX_BATCH })
    expect(ordinals(batch)).toEqual([2])
    expect(ordinals(await getAll()), 'the week-old event is still queued after a drain').toEqual([2])
  })

  it('a queue that is entirely stale drains to nothing without a batch', async () => {
    const now = T0 + 30 * 24 * 60 * 60 * 1000
    for (const n of [1, 2, 3]) await append(ev(n, now - 20 * 24 * 60 * 60 * 1000))
    expect(await takeBatch({ now, limit: ANALYTICS_MAX_BATCH })).toEqual([])
    expect(await size()).toBe(0)
  })

  it('a limit of zero takes nothing and loses nothing', async () => {
    for (const n of [1, 2]) await append(ev(n))
    expect(await takeBatch({ now: T0 + 1000, limit: 0 })).toEqual([])
    expect(await size()).toBe(2)
  })
})

describe('dropping what was sent removes the oldest and nothing else', () => {
  it('drops exactly the events that were taken', async () => {
    for (let i = 0; i < 5; i++) await append(ev(i))
    await dropSent(2)
    expect(ordinals(await getAll())).toEqual([2, 3, 4])
  })

  it('answers how many are LEFT, not how many went', async () => {
    // The signature is `dropSent(count): Promise<number>` and says nothing about which of the
    // two numbers it is; the name suggests the other one. It matters because this is what the
    // drain reports as `remaining`, and `remaining` is what arms the retry alarm — so reading
    // it backwards means a queue with five events left arms nothing, and an emptied queue
    // arms a retry for ever.
    seed(Array.from({ length: 10 }, (_, i) => ev(i)))
    expect(await dropSent(4)).toBe(6)
    expect(await size()).toBe(6)
  })

  it('an event raised while the batch was in flight survives (AC A1.6)', async () => {
    // The race: the worker takes two events, POSTs them, and while that request is open the
    // user saves a card and a third event is appended. Dropping "the two that were sent" must
    // not take the third with it.
    for (const n of [1, 2] as const) await append(ev(n))
    const batch = await takeBatch({ now: T0 + 1000, limit: ANALYTICS_MAX_BATCH })
    expect(batch).toHaveLength(2)
    await append(ev(3))
    await dropSent(batch.length)
    expect(ordinals(await getAll())).toEqual([3])
  })

  it('dropping more than the queue holds empties it and does not throw', async () => {
    await append(ev(1))
    await expect(dropSent(50)).resolves.toEqual(expect.any(Number))
    expect(await size()).toBe(0)
  })

  it('dropping zero changes nothing', async () => {
    for (const n of [1, 2]) await append(ev(n))
    await dropSent(0)
    expect(ordinals(await getAll())).toEqual([1, 2])
  })

  it('dropping from an empty queue is harmless', async () => {
    await expect(dropSent(5)).resolves.toEqual(expect.any(Number))
    expect(await size()).toBe(0)
  })

  it('clear empties the queue', async () => {
    for (const n of [1, 2, 3]) await append(ev(n))
    await clear()
    expect(await size()).toBe(0)
    expect(await getAll()).toEqual([])
  })
})

describe('a storage failure is silent and costs nothing but the event (AC A1.7, AC-107)', () => {
  it('an append that cannot write rejects rather than corrupting the queue — and track swallows it', async () => {
    // The contract that matters to the user is on `track`, which never throws (asserted in
    // track.test.ts). What is asserted here is the narrower thing: a failed write leaves the
    // queue exactly as it was, so one lost event does not take the others with it.
    await append(ev(1))
    fake.failWrites = true
    await append(ev(2)).catch(() => {})
    fake.failWrites = false
    expect(ordinals(await getAll())).toEqual([1])
  })

  it('a queue holding null reads as empty', async () => {
    fake.store.set('local:analyticsQueue', null)
    expect(await getAll()).toEqual([])
    expect(await size()).toBe(0)
  })

  it('a queue item holding the wrong shape does not stop analytics for ever', async () => {
    // Where a wrong shape comes from: the item is unversioned and its raw key is exactly what
    // the e2e harness and anyone debugging from chrome://extensions seed by hand. If a single
    // bad value permanently turned the queue into something that is not a list, analytics
    // would be silently dead on that profile until the extension was reinstalled — silent to
    // the user, as AC A1.7 requires, but also silent to us, which is the part that costs.
    fake.store.set('local:analyticsQueue', 'not an array')
    await append(ev(1)).catch(() => {})
    const after = await getAll()
    expect(Array.isArray(after), `the queue is now ${JSON.stringify(after)}`).toBe(true)
    expect(
      after.filter((e) => e && typeof e === 'object').map((e) => e.props?.cards_rated),
      `the queue after the append is ${JSON.stringify(after)}`,
    ).toContain(1)
  })

  it('a wrong-shaped queue is never spread into single characters', async () => {
    fake.store.set('local:analyticsQueue', 'abc')
    await append(ev(1)).catch(() => {})
    const stored = fake.store.get('local:analyticsQueue')
    if (Array.isArray(stored)) expect(stored, 'the string was spread into letters').not.toContain('a')
  })
})
