// The durable analytics queue (AC-106, DD-32).
//
// Its own unversioned array item, `local:analyticsQueue`, written through the same
// module-level serialising chain `local:cards-outbox` uses.
//
// EXACTLY ONE CONTEXT CALLS ANYTHING IN THIS MODULE: the background worker (AC-110).
// Every other context reaches the queue by sending it one message. That is what makes the
// per-context chain above sufficient — a promise chain only serialises the context it
// lives in, and there is now only one. With two, `chrome.storage`'s lack of a
// compare-and-set plus `dropSent`'s delete-by-position meant a page's stale whole-array
// write could put up to fifty already-sent events back on disk, or the worker's
// truncating write could erase a fresh one. AC-106 still holds across eviction, because
// MV3 wakes the worker to deliver the message that carries the event.
//
// Three deliberate departures from the card outbox:
//   * It is BOUNDED and drops the OLDEST. The outbox is uncapped on purpose — it holds
//     the user's own cards and losing one is a real loss. Telemetry is the opposite: it
//     must never grow into the user's storage quota to preserve itself. Dropping the
//     NEWEST was considered and rejected: it preserves funnel prefixes but freezes the
//     window at the moment the outage began, and a frozen window is invisible — it
//     answers a question nobody asked while looking current. A truncated tail shows up
//     as a rate mismatch somebody notices.
//   * A drain is a BATCH, not an op at a time (the backend's 16 KB body cap applies).
//   * Events older than `ANALYTICS_MAX_AGE_MS` are discarded at DRAIN time, not at
//     enqueue: a queue that has waited a week belongs to a browsing session nobody will
//     ask about, and the client clock that stamped it is its least trustworthy field.
import { storage } from 'wxt/storage'
import {
  ANALYTICS_MAX_AGE_MS,
  ANALYTICS_QUEUE_MAX,
  type AnalyticsEvent,
} from '@say-again/shared'

const queueItem = storage.defineItem<AnalyticsEvent[]>('local:analyticsQueue', {
  fallback: [],
})

let writeChain: Promise<unknown> = Promise.resolve()

function enqueueWrite<T>(op: () => Promise<T>): Promise<T> {
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

/**
 * The ONE read of the stored value, and the one place its shape is trusted.
 *
 * `defineItem`'s `fallback` covers absent and `null`; it does NOT cover a value of the
 * wrong TYPE, and this item is unusually exposed to one. It is unversioned, so its raw
 * key on disk is a bare array with no `$` metadata companion — which is exactly what the
 * e2e harness seeds by hand and what anyone debugging from `chrome://extensions` edits
 * by hand. A string there is not hypothetical: our own test rig can produce it.
 *
 * Without this guard the damage is not the obvious one. Spreading a STRING in JavaScript
 * yields its letters, so `'abc'` becomes `['a','b','c']` and the next real event is
 * appended after them — three junk entries that travel to `POST /a/e`, fail the shared
 * Zod schema, take a 400, and are correctly treated by the drain as a permanent verdict.
 * The real event is discarded WITH the garbage. A value that is not an array is
 * therefore read as an empty queue, and the next write replaces it with a real one.
 */
function readQueue(value: unknown): AnalyticsEvent[] {
  return Array.isArray(value) ? (value as AnalyticsEvent[]) : []
}

/** Pure overflow reducer — exported so the drop-the-oldest rule is testable. */
export function withinBound(events: AnalyticsEvent[]): AnalyticsEvent[] {
  if (events.length <= ANALYTICS_QUEUE_MAX) return events
  return events.slice(events.length - ANALYTICS_QUEUE_MAX)
}

/** Pure age filter — exported for the same reason. `at` is the CLIENT clock, so a
 *  malformed or unparsable stamp is treated as expired rather than kept forever. */
export function withoutExpired(events: AnalyticsEvent[], now: number): AnalyticsEvent[] {
  return events.filter((event) => {
    const at = Date.parse(event.at)
    if (!Number.isFinite(at)) return false
    return now - at <= ANALYTICS_MAX_AGE_MS
  })
}

export function append(event: AnalyticsEvent): Promise<void> {
  return enqueueWrite(async () => {
    const events = readQueue(await queueItem.getValue())
    await queueItem.setValue(withinBound([...events, event]))
  })
}

export async function getAll(): Promise<AnalyticsEvent[]> {
  await writeChain.catch(() => {})
  return readQueue(await queueItem.getValue())
}

/**
 * A PEEK, not a take, despite the name — the events it returns are still in the queue
 * when it resolves, and only `dropSent` removes them. That is required rather than
 * incidental: AC-106 says a raised event must survive, so nothing may leave the queue
 * until the backend has actually taken it. A drain that dies mid-request loses nothing.
 *
 * The one thing it DOES write is the pruning: events older than `ANALYTICS_MAX_AGE_MS`
 * are discarded here (at drain time, not at enqueue), and the pruned queue is written
 * back before the batch is cut from it.
 *
 * @returns the OLDEST `limit` events that survived pruning.
 */
export function takeBatch(opts: { now: number; limit: number }): Promise<AnalyticsEvent[]> {
  return enqueueWrite(async () => {
    const events = readQueue(await queueItem.getValue())
    const live = withoutExpired(events, opts.now)
    if (live.length !== events.length) await queueItem.setValue(live)
    return live.slice(0, Math.max(0, opts.limit))
  })
}

/**
 * Removes the `count` oldest events after a drain the backend accepted.
 *
 * @param count how many events to REMOVE — the size of the batch that was accepted.
 * @returns how many events are LEFT afterwards. **Not** how many were removed, which
 * the name reads like. The distinction is load-bearing rather than pedantic: this value
 * becomes `DrainResult.remaining`, and `remaining > 0` is what arms the one-minute flush
 * alarm. Read backwards, an emptied queue would re-arm the alarm forever and a queue
 * with work left in it would never be retried at all.
 *
 * Removing by POSITION rather than by identity is deliberate, and its residual is named —
 * though not the residual first written here, which described a SECOND CONTEXT racing this
 * one. There is no second context any more (AC-110). What is left is the worker racing
 * itself: an `append` landing between the drain's `takeBatch` and this call normally
 * changes nothing, because it goes on the end — but an append that overflows the 200-event
 * cap drops from the FRONT, so the positions this call is about to remove have shifted,
 * and a couple of events at the boundary are dropped unsent or sent a second time. It
 * takes a full queue and an in-flight drain in the same instant.
 *
 * Giving every queued event an identity to close it would be a second identity beside the
 * `uuid` each event already carries, used for nothing else — and the vendor already
 * de-duplicates the "sent twice" half of the residual on exactly that field.
 */
export function dropSent(count: number): Promise<number> {
  return enqueueWrite(async () => {
    const events = readQueue(await queueItem.getValue())
    const remaining = events.slice(Math.min(Math.max(0, count), events.length))
    await queueItem.setValue(remaining)
    return remaining.length
  })
}

/** How many events are queued. Read-only — used by the drain to decide whether the
 *  flush alarm should stay armed, so it must not write and must not fire a watch. */
export async function size(): Promise<number> {
  await writeChain.catch(() => {})
  return readQueue(await queueItem.getValue()).length
}

export function clear(): Promise<void> {
  return enqueueWrite(() => queueItem.setValue([]))
}
