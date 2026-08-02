// The durable analytics queue (AC A1.6, DD-32).
//
// Its own unversioned array item, `local:analyticsQueue`, written through the same
// module-level serialising chain `local:cards-outbox` uses. The handoff between the
// context that raises an event and the worker that sends it is STORAGE, not a message:
// the event is durable the moment the write resolves, so MV3 evicting the worker
// between raising and sending cannot cost an event. A `runtime.sendMessage` would put
// the event in flight and in nobody's storage for exactly the window AC A1.6 names.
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
    const events = await queueItem.getValue()
    await queueItem.setValue(withinBound([...events, event]))
  })
}

export async function getAll(): Promise<AnalyticsEvent[]> {
  await writeChain.catch(() => {})
  return queueItem.getValue()
}

/**
 * One serialised operation that discards expired events (writing the pruned queue
 * back) and returns the OLDEST `limit` of what remains, without removing them: nothing
 * is dropped until the drain knows the backend actually took it.
 */
export function takeBatch(opts: { now: number; limit: number }): Promise<AnalyticsEvent[]> {
  return enqueueWrite(async () => {
    const events = await queueItem.getValue()
    const live = withoutExpired(events, opts.now)
    if (live.length !== events.length) await queueItem.setValue(live)
    return live.slice(0, Math.max(0, opts.limit))
  })
}

/**
 * Removes the `count` oldest events after a drain the backend accepted, and answers
 * how many are left (which is what arms or clears the flush alarm).
 *
 * Removing by POSITION rather than by identity is deliberate and its one residual is
 * named: a queued event has no id — it is exactly the wire shape — so an overflow drop
 * landing from ANOTHER context between the batch snapshot and this call would shift the
 * window and cost a couple of analytics events. Giving every event an id to close that
 * would put a field on the wire that exists for nothing else, for a window that needs
 * a full queue and a concurrent drain in the same instant. This is the same residual
 * DD-30 already accepts for `local:ui`.
 */
export function dropSent(count: number): Promise<number> {
  return enqueueWrite(async () => {
    const events = await queueItem.getValue()
    const remaining = events.slice(Math.min(Math.max(0, count), events.length))
    await queueItem.setValue(remaining)
    return remaining.length
  })
}

/** How many events are queued. Read-only — used by the drain to decide whether the
 *  flush alarm should stay armed, so it must not write and must not fire a watch. */
export async function size(): Promise<number> {
  await writeChain.catch(() => {})
  return (await queueItem.getValue()).length
}

export function clear(): Promise<void> {
  return enqueueWrite(() => queueItem.setValue([]))
}
