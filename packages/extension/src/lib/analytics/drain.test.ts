import { describe, it, expect, vi } from 'vitest'

// The drain — the only place in the extension that reaches the network for analytics, and the
// only place the install id is read (DD-32). What it must never do is lose an event that the
// backend did not accept, and what it must never do to the user is anything at all.
//
// Written from AC-105, AC-106, AC-107, SRS §4.19, DD-32 and the
// `DrainDeps` / `DrainResult` shapes fixed in the module's own exported interface. The body of
// `drain.ts` has not been read; every dependency is injected, so nothing here needs it.

import { drainAnalytics, shouldDropBatch, MAX_DRAIN_BODY_BYTES } from './drain'
import type { DrainDeps } from './drain'
import { ANALYTICS_MAX_BATCH } from '@say-again/shared'
import type { AnalyticsEvent } from '@say-again/shared'

const INSTALL_ID = 'f3a1c9d2-4b6e-4f21-9c7d-1e2b3c4d5e6f'
const BASE = 'https://api.say-again.app'

const ev = (n: number): AnalyticsEvent => ({
  name: 'phrase_replayed',
  props: { surface: 'capture_popup', n } as AnalyticsEvent['props'],
  at: new Date(1_700_000_000_000 + n).toISOString(),
  // `uuid` is minted once at track() time and stored on the queued record, so a fixture
  // event has a stable one keyed to its ordinal (added when the field landed, 2026-08-02).
  uuid: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
})

/** A batch of `n` events, plus spies for everything the drain is allowed to touch. */
function rig(opts: {
  batch?: AnalyticsEvent[]
  respond?: (body: string) => Response | Promise<Response>
  fetchRejects?: boolean
  queueSizeAfter?: number
  getInstallId?: () => Promise<string>
  /** The Firefox data-collection consent gate (item B4). Allowed unless a case says otherwise. */
  isCollectionAllowed?: () => Promise<boolean>
} = {}) {
  const batch = opts.batch ?? [ev(1), ev(2), ev(3)]
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const dropped: number[] = []

  const fetchImpl = vi.fn(async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    if (opts.fetchRejects) throw new TypeError('Failed to fetch')
    const body = typeof init?.body === 'string' ? init.body : ''
    return opts.respond ? await opts.respond(body) : new Response(null, { status: 204 })
  }) as unknown as typeof globalThis.fetch

  const deps: DrainDeps = {
    fetch: fetchImpl,
    baseUrl: BASE,
    getInstallId: opts.getInstallId ?? vi.fn(async () => INSTALL_ID),
    takeBatch: vi.fn(async ({ limit }) => batch.slice(0, limit)),
    // `dropSent(count)` answers how many events are LEFT, not how many went — that is what
    // `DrainResult.remaining` turns out to be built from. The signature
    // (`dropSent(count): Promise<number>`) does not say which of the two it is, and the
    // opposite reading is the one the name suggests; it is pinned here so it cannot drift.
    dropSent: vi.fn(async (count: number) => {
      dropped.push(count)
      return opts.queueSizeAfter ?? 0
    }),
    getQueueSize: vi.fn(async () => opts.queueSizeAfter ?? 0),
    now: () => 1_700_000_000_000,
    // Every case that is not ABOUT the consent gate runs with collection allowed, which is
    // what a Chrome build answers on the first line of `data-collection-consent.ts`. So the
    // thirty-odd cases above and below this line are, collectively, the proof that Chrome's
    // behaviour is unchanged: they were written before the gate existed and still describe
    // it exactly.
    isCollectionAllowed: opts.isCollectionAllowed ?? vi.fn(async () => true),
  }

  return { deps, calls, dropped, batch, fetchImpl }
}

const bodyOf = (calls: Array<{ init: RequestInit | undefined }>) =>
  JSON.parse(String(calls[0]?.init?.body ?? '{}')) as { install_id?: string; events?: AnalyticsEvent[] }

describe('an empty queue is not a request (AC-105)', () => {
  it('does not call the backend at all', async () => {
    const { deps, calls } = rig({ batch: [] })
    const result = await drainAnalytics(deps)
    expect(calls).toEqual([])
    expect(result).toEqual({ sent: 0, remaining: 0 })
  })

  it('does not read the install id when there is nothing to send', async () => {
    const getInstallId = vi.fn(async () => INSTALL_ID)
    const { deps } = rig({ batch: [], getInstallId })
    await drainAnalytics(deps)
    expect(getInstallId).not.toHaveBeenCalled()
  })
})

describe('the request is what the ingest route expects (DD-32)', () => {
  it('POSTs to /a/e on our own origin', async () => {
    const { deps, calls } = rig()
    await drainAnalytics(deps)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(`${BASE}/a/e`)
    expect(String(calls[0].init?.method).toUpperCase()).toBe('POST')
  })

  it('carries `{ install_id, events }` and nothing else', async () => {
    const { deps, calls, batch } = rig()
    await drainAnalytics(deps)
    const body = bodyOf(calls)
    expect(Object.keys(body).sort()).toEqual(['events', 'install_id'])
    expect(body.install_id).toBe(INSTALL_ID)
    expect(body.events).toEqual(batch)
  })

  it('reads the install id once per request and attaches it once, never per event', async () => {
    // DD-32: "read once per request and attached as install_id — never stored on a queued
    // event". A per-event copy would mean a batch could straddle two identities.
    const getInstallId = vi.fn(async () => INSTALL_ID)
    const { deps, calls } = rig({ getInstallId })
    await drainAnalytics(deps)
    expect(getInstallId).toHaveBeenCalledTimes(1)
    for (const e of bodyOf(calls).events ?? []) expect(JSON.stringify(e)).not.toContain(INSTALL_ID)
  })

  it('sends no credentials — the route is unauthenticated by design (DD-32)', async () => {
    const { deps, calls } = rig()
    await drainAnalytics(deps)
    const headers = new Headers((calls[0].init?.headers ?? {}) as HeadersInit)
    expect(headers.get('authorization')).toBeNull()
    expect(headers.get('cookie')).toBeNull()
    expect(calls[0].init?.credentials ?? 'omit').not.toBe('include')
  })

  it('asks for at most one batch of events (DD-32)', async () => {
    const { deps } = rig({ batch: Array.from({ length: 200 }, (_, i) => ev(i)) })
    await drainAnalytics(deps)
    expect(deps.takeBatch).toHaveBeenCalledWith(expect.objectContaining({ limit: ANALYTICS_MAX_BATCH }))
  })

  it('passes a clock to the batch so week-old events are pruned at drain time', async () => {
    const { deps } = rig()
    await drainAnalytics(deps)
    expect(deps.takeBatch).toHaveBeenCalledWith(expect.objectContaining({ now: expect.any(Number) }))
  })
})

describe('the body fits the backend’s 16 KB cap, or the queue jams for ever', () => {
  it('names the cap in one place, at or under 16 KB', () => {
    expect(MAX_DRAIN_BODY_BYTES).toBeGreaterThan(0)
    expect(MAX_DRAIN_BODY_BYTES).toBeLessThanOrEqual(16 * 1024)
  })

  it('a full batch of fat events is trimmed rather than posted oversized', async () => {
    // The failure this closes: fifty events whose JSON runs past the shared body cap are
    // rejected by our own backend on every single attempt. Under "a 4xx means drop" the
    // events vanish; under "a 4xx means retry" the queue never moves again. Either way the
    // dataset silently stops, and nobody is told — AC-107 guarantees the user is not.
    const fat = Array.from({ length: ANALYTICS_MAX_BATCH }, (_, i) => ({
      name: 'phrase_saved' as const,
      props: {
        word_count: i,
        translation_lang: 'x'.repeat(64),
        had_translation: true,
        precise_timing: false,
        deck_size_after: i,
      },
      at: new Date(1_700_000_000_000 + i).toISOString(),
      uuid: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    }))
    const { deps, calls } = rig({ batch: fat })
    await drainAnalytics(deps)

    expect(calls).toHaveLength(1)
    const bytes = new TextEncoder().encode(String(calls[0].init?.body)).length
    expect(bytes, `posted ${bytes} bytes against a ${MAX_DRAIN_BODY_BYTES}-byte cap`).toBeLessThanOrEqual(
      MAX_DRAIN_BODY_BYTES,
    )
  })

  it('a trimmed batch still sends something, and only drops what it sent', async () => {
    const fat = Array.from({ length: ANALYTICS_MAX_BATCH }, (_, i) => ({
      name: 'phrase_saved' as const,
      props: { translation_lang: 'x'.repeat(64), word_count: i },
      at: new Date(1_700_000_000_000 + i).toISOString(),
      uuid: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    }))
    const { deps, calls, dropped } = rig({ batch: fat, queueSizeAfter: 10 })
    const result = await drainAnalytics(deps)
    const sentCount = (bodyOf(calls).events ?? []).length
    expect(sentCount).toBeGreaterThan(0)
    expect(result.sent).toBe(sentCount)
    expect(dropped).toEqual([sentCount])
  })
})

describe('an accepted batch leaves the queue; a rejected one does not (AC-106)', () => {
  it('204 — the events are dropped and reported as sent', async () => {
    const { deps, dropped } = rig({ queueSizeAfter: 0 })
    const result = await drainAnalytics(deps)
    expect(dropped).toEqual([3])
    expect(result).toEqual({ sent: 3, remaining: 0 })
  })

  it('reports what is still queued, which is what arms the retry alarm', async () => {
    // A drain that leaves a remainder must say so: DD-32 arms the `analytics-flush` alarm
    // only when the queue is non-empty and clears it when it empties, so a `remaining` that
    // under-reports turns the retry into a queue that waits for the next save that may never
    // come, and one that over-reports turns the alarm into the poll DD-32 refused to build.
    const { deps } = rig({ queueSizeAfter: 17 })
    expect((await drainAnalytics(deps)).remaining).toBe(17)
  })

  it('a drain that leaves a remainder still reports everything it sent', async () => {
    const { deps } = rig({ queueSizeAfter: 17 })
    expect((await drainAnalytics(deps)).sent).toBe(3)
  })

  it('the backend being down loses nothing — the batch stays queued', async () => {
    const { deps, dropped } = rig({ fetchRejects: true, queueSizeAfter: 3 })
    const result = await drainAnalytics(deps)
    expect(dropped, 'events were dropped even though the request never landed').toEqual([])
    expect(result.sent).toBe(0)
  })

  it('a 500 loses nothing — the server will be back', async () => {
    const { deps, dropped } = rig({ respond: () => new Response('boom', { status: 500 }), queueSizeAfter: 3 })
    const result = await drainAnalytics(deps)
    expect(dropped).toEqual([])
    expect(result.sent).toBe(0)
  })

  it('a 503 loses nothing', async () => {
    const { deps, dropped } = rig({ respond: () => new Response(null, { status: 503 }), queueSizeAfter: 3 })
    await drainAnalytics(deps)
    expect(dropped).toEqual([])
  })

  it('a 400 DOES drop the batch — a body the server will never accept must not jam the queue', async () => {
    const { deps, dropped } = rig({ respond: () => new Response('bad', { status: 400 }) })
    await drainAnalytics(deps)
    expect(dropped, 'a permanently-rejected batch stayed queued and will block every later drain').toEqual([3])
  })
})

describe('shouldDropBatch — which answers mean "never try this again"', () => {
  it('a success means drop: the events arrived', () => {
    for (const status of [200, 202, 204]) expect(shouldDropBatch(status), `${status}`).toBe(true)
  })

  it('a permanent refusal means drop: retrying cannot change the answer', () => {
    // AC-105: the client "must not retry into a hole". A 400/404/413/422 from our
    // own backend is a hole — the same body will be refused for ever, and a queue that never
    // empties both blocks every later event and never clears its own storage.
    for (const status of [400, 404, 413, 422]) expect(shouldDropBatch(status), `${status}`).toBe(true)
  })

  it('a server fault means keep: the events are still good', () => {
    for (const status of [500, 502, 503, 504]) expect(shouldDropBatch(status), `${status}`).toBe(false)
  })

  it('a rate limit means keep — "too many, come back later" is not a refusal', () => {
    // NOTE, and the one place in this file where the criteria are silent. DD-32 puts a per-IP
    // limiter on `/a/e`, so 429 is an answer our own backend really gives. It is a 4xx, but
    // unlike the rest of the family it explicitly says the SAME body will be accepted later.
    // Dropping on it means a burst of activity is exactly what deletes its own record.
    // If this fails, it is the interface that needs the ruling, not this assertion.
    expect(shouldDropBatch(429)).toBe(false)
  })

  it('is a plain boolean for any status, including nonsense', () => {
    for (const status of [0, 1, 199, 301, 418, 599, 999])
      expect(typeof shouldDropBatch(status), `${status}`).toBe('boolean')
  })
})

describe('the drain can never break the worker or the product (AC-107)', () => {
  it('does not reject when the network is gone', async () => {
    const { deps } = rig({ fetchRejects: true })
    await expect(drainAnalytics(deps)).resolves.toEqual({ sent: 0, remaining: expect.any(Number) })
  })

  it('does not reject when the install id cannot be read', async () => {
    const { deps } = rig({ getInstallId: vi.fn(async () => Promise.reject(new Error('storage gone'))) })
    await expect(drainAnalytics(deps)).resolves.toEqual(expect.objectContaining({ sent: 0 }))
  })

  it('does not reject when the queue itself throws', async () => {
    const { deps } = rig()
    deps.takeBatch = vi.fn(async () => Promise.reject(new Error('storage gone')))
    await expect(drainAnalytics(deps)).resolves.toEqual(expect.objectContaining({ sent: 0 }))
  })

  it('does not reject when dropping the sent events fails', async () => {
    const { deps } = rig()
    deps.dropSent = vi.fn(async () => Promise.reject(new Error('storage gone')))
    await expect(drainAnalytics(deps)).resolves.toEqual(expect.any(Object))
  })

  it('a failed drop still reports the events that are STILL queued, so the retry stays armed', async () => {
    // Review finding, 2026-08-02. `dropSent` is a WRITE and the backend has already
    // answered 204 by the time it runs, so the realistic failure is a full storage quota
    // — writes refused, reads fine. `remaining` is not a report, it is what arms or
    // clears the one-minute flush alarm: answering 0 here CLEARS it, and the three
    // events still sitting in the queue then wait for some unrelated save to wake the
    // worker. If none comes they are deleted by the seven-day prune, having been sent
    // once and counted never.
    const { deps } = rig({ queueSizeAfter: 3 })
    deps.dropSent = vi.fn(async () => Promise.reject(new Error('quota exceeded')))
    const result = await drainAnalytics(deps)
    expect(result.remaining, 'the retry alarm would have been cleared over a full queue').toBe(3)
  })

  it('still answers when the queue cannot even be counted', async () => {
    const { deps } = rig()
    deps.dropSent = vi.fn(async () => Promise.reject(new Error('storage gone')))
    deps.getQueueSize = vi.fn(async () => Promise.reject(new Error('storage gone')))
    await expect(drainAnalytics(deps)).resolves.toEqual({ sent: 0, remaining: 0 })
  })

  it('does not reject when the response body is unreadable', async () => {
    const { deps } = rig({
      respond: () =>
        ({
          ok: true,
          status: 204,
          get body(): never {
            throw new Error('boom')
          },
          text: () => Promise.reject(new Error('boom')),
          json: () => Promise.reject(new Error('boom')),
        }) as unknown as Response,
    })
    await expect(drainAnalytics(deps)).resolves.toEqual(expect.any(Object))
  })

  it('always answers with two numbers, whatever went wrong', async () => {
    for (const deps of [rig().deps, rig({ fetchRejects: true }).deps, rig({ batch: [] }).deps]) {
      const result = await drainAnalytics(deps)
      expect(typeof result.sent).toBe('number')
      expect(typeof result.remaining).toBe('number')
      expect(result.sent).toBeGreaterThanOrEqual(0)
      expect(result.remaining).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('the data-collection consent gate (item B4, DD-33 decision 7)', () => {
  // On Firefox the analytics category can only be OPTIONAL — Mozilla forbids requiring it —
  // so the add-on must send nothing until the user grants it. The gate sits here, at the
  // single place the extension transmits, so one check covers every event from every
  // surface.

  it('sends nothing at all when collection is not allowed', async () => {
    const { deps, calls } = rig({ isCollectionAllowed: async () => false })
    const result = await drainAnalytics(deps)

    expect(calls).toEqual([])
    expect(result.sent).toBe(0)
  })

  it('does not remove anything from the queue — the events are held, not lost', async () => {
    const { deps, dropped } = rig({ isCollectionAllowed: async () => false })
    await drainAnalytics(deps)
    expect(dropped).toEqual([])
  })

  it('does not even read the queue or the install id', async () => {
    // The refusal comes BEFORE the queue is touched, which is what keeps a device that will
    // never be allowed to send from doing storage work on every worker wake.
    const getInstallId = vi.fn(async () => INSTALL_ID)
    const { deps } = rig({ isCollectionAllowed: async () => false, getInstallId })
    await drainAnalytics(deps)

    expect(getInstallId).not.toHaveBeenCalled()
    expect(deps.takeBatch).not.toHaveBeenCalled()
  })

  it('reports no remainder, so the retry alarm is not armed to poll a refusal forever', async () => {
    // `remaining` is not a report, it is what arms or clears the one-minute alarm. A
    // truthful remainder here would wake the worker every minute to be refused again, on a
    // machine where nothing can change until the user grants the permission by hand.
    const { deps } = rig({ isCollectionAllowed: async () => false, queueSizeAfter: 42 })
    const result = await drainAnalytics(deps)
    expect(result.remaining).toBe(0)
  })

  it('sends normally the moment collection becomes allowed, backlog and all', async () => {
    // A grant is a user action in `about:addons`; nothing here has to be re-armed for the
    // queue to move afterwards, because the events were never dropped.
    let allowed = false
    const { deps, calls } = rig({ isCollectionAllowed: async () => allowed })

    await drainAnalytics(deps)
    expect(calls).toEqual([])

    allowed = true
    const result = await drainAnalytics(deps)
    expect(calls).toHaveLength(1)
    expect(result.sent).toBe(3)
  })

  it('is asked on every drain, not once and cached', async () => {
    // Consent is revocable from `about:addons` at any time, so an answer cached for the
    // life of the worker would keep sending after the user had withdrawn it.
    const isCollectionAllowed = vi.fn(async () => true)
    const { deps } = rig({ isCollectionAllowed })
    await drainAnalytics(deps)
    await drainAnalytics(deps)
    expect(isCollectionAllowed).toHaveBeenCalledTimes(2)
  })

  it('an empty queue still sends nothing and still reports nothing (the two paths agree)', async () => {
    const { deps, calls } = rig({ batch: [], isCollectionAllowed: async () => false })
    const result = await drainAnalytics(deps)
    expect(calls).toEqual([])
    expect(result).toEqual({ sent: 0, remaining: 0 })
  })
})
