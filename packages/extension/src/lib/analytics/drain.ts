// The drain: the ONE place the extension SENDS analytics (DD-32).
//
// It is where the install id is ATTACHED — read once per request and never stored on a
// queued event, which is what keeps a queue of events from being a queue of identities.
// It is not the only place the id is read, and an earlier draft of this line said it was:
// the worker's start-up reads it a second time to build the uninstall URL
// (`uninstall-url.ts`), which DD-32 names. Both readers are the worker; no page context
// reads it at all.
//
// It runs in the background worker only. A content script POSTing this itself would be
// wrong twice over: a content script on youtube.com is bound by the PAGE's CORS rules
// despite our host permission (measured — it is why `warm-backend.ts` uses
// `mode: 'no-cors'`), and a page can be closed mid-flight, which is exactly the
// durability AC-106 asks for.
//
// So a content script's whole part in analytics is to scrub, stamp and send ONE message
// (AC-110); the worker owns everything after that — the queue, the session window, the
// install id and this fetch.
//
// Pure and injectable in the house style, so every branch below is reachable by a unit
// test with no real network and no real storage.
import {
  ANALYTICS_MAX_BATCH,
  type AnalyticsEvent,
} from '@say-again/shared'

export interface DrainDeps {
  fetch: typeof globalThis.fetch
  baseUrl: string
  /** Read once per request and attached as `install_id` — never stored on an event. */
  getInstallId(): Promise<string>
  takeBatch(opts: { now: number; limit: number }): Promise<AnalyticsEvent[]>
  dropSent(count: number): Promise<number>
  getQueueSize(): Promise<number>
  now?: () => number
  /**
   * May this runtime transmit analytics at all? (DD-33, decision 7; item B4.)
   *
   * A Firefox add-on must declare every data-collection category it sends, and Mozilla
   * forbids requiring the one product analytics falls under — so on Firefox analytics is
   * opt-in by construction and sending without the grant is a policy breach.
   *
   * It is a REQUIRED dependency, not an optional one with a permissive default, and that is
   * deliberate: an optional field would let a construction site forget it and ship a build
   * that sends without consent, silently and with every test still green. Required means the
   * compiler makes every caller answer. The real implementation is
   * `analytics/data-collection-consent.ts`, whose first act is to let a build that declares
   * no data collection — every Chrome build — straight through.
   */
  isCollectionAllowed(): Promise<boolean>
}

export interface DrainResult {
  /** Events the backend accepted (and which have been removed from the queue). */
  sent: number
  /** Events still queued afterwards — non-zero is what arms the flush alarm. */
  remaining: number
}

/**
 * Keep the JSON body comfortably under the backend's global 16 KB cap (`app.ts`).
 * The cap is enforced BEFORE the body is parsed, so an oversized batch is rejected as
 * `validation_failed` — a 4xx the drain would then treat as permanent and discard.
 * Trimming here is what stops a queue of unusually fat events from silently deleting
 * itself one 400 at a time.
 */
export const MAX_DRAIN_BODY_BYTES = 14 * 1024

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/**
 * How many events are queued, or `0` when even asking fails.
 *
 * Used on the paths where the drain has already lost. `remaining` is not a report — it
 * is the decision that arms or clears the one-minute retry alarm — so on a failure the
 * honest answer is to go and look, not to assume the queue is empty.
 */
async function safeQueueSize(deps: DrainDeps): Promise<number> {
  try {
    return await deps.getQueueSize()
  } catch {
    return 0
  }
}

/**
 * Answers whether a batch the backend has responded to should be REMOVED from the
 * queue.
 *
 * No acceptance criterion states this rule, so it is written down here rather than left
 * resting on care. It is "drop what the server has JUDGED, keep what it has not":
 *   * 2xx — taken. Drop. (`/a/e` answers 204 whether or not it is configured, so the
 *     client cannot tell and does not retry into a hole.)
 *   * **429 — throttled, not judged. KEEP.** It is the one temporary 4xx, and it is
 *     temporary because we produce it ourselves: the per-IP fixed-window limiter in
 *     front of `/a/e` (`ANALYTICS_RATE_LIMIT`, 60/min) rejects the request without ever
 *     looking at the body, so the identical bytes are accepted a minute later. The
 *     remainder keeps the flush alarm armed, so the retry costs nothing extra.
 *   * other 4xx — a verdict on these exact bytes (a malformed body, a batch over the
 *     shared 16 KB cap, a route an older backend does not have). Retrying can only fail
 *     again, and a wedged queue is a worse outcome than a lost analytics window.
 *   * 5xx — our own side is unwell and the body was never judged. Keep; this is the
 *     outage the durable queue exists for.
 */
export function shouldDropBatch(status: number): boolean {
  if (status >= 200 && status < 300) return true
  if (status === 429) return false
  return status >= 400 && status < 500
}

/**
 * Sends at most one request. Never throws: every failure path returns a result and
 * changes nothing about what the extension does (AC-107).
 */
export async function drainAnalytics(deps: DrainDeps): Promise<DrainResult> {
  const now = (deps.now ?? Date.now)()
  try {
    // THE CONSENT GATE (DD-33, decision 7; item B4). Before the queue is even read: this is
    // the one place the extension transmits, so one check here covers every event from every
    // surface, which is the shape DD-32 already had.
    //
    // `remaining: 0` rather than the real queue size, and the difference matters because
    // `remaining` is not a report — it is what arms or clears the one-minute retry alarm
    // (`createAnalyticsFlusher` below: a remainder arms, a zero clears). A truthful remainder
    // here would arm a REPEATING alarm that wakes the worker every minute to be refused again
    // and re-arm itself, forever, on a machine where nothing can change until the user grants
    // the permission by hand in `about:addons`. Saying nothing remains loses nothing: the
    // events are still in the queue, and the next flush after a grant sends them.
    //
    // WHAT ACTUALLY BOUNDS THAT QUEUE WHILE CONSENT IS WITHHELD — and it is NOT the seven-day
    // prune. That prune is a side effect of `takeBatch`, five lines below this return, which
    // in this state is never reached, so NOTHING here is ever discarded by age. The only
    // thing bounding the queue is the 200-event cap `append` applies on the way in (the queue
    // repository's `withinBound`), which drops the OLDEST on overflow. A device that never
    // grants consent therefore holds at most the two hundred most recent events, of any age,
    // and transmits none of them.
    //
    // (That repository is named here in prose rather than spelled out, deliberately: the
    // AC-110 boundary test decides who writes the queue by looking for the module's NAME in
    // a file's text, so writing it in a comment would report this file as a second writer.)
    //
    // On the day consent IS granted, the first drain to get past this line calls `takeBatch`,
    // which discards everything older than seven days AND WRITES THE PRUNED QUEUE BACK before
    // cutting a batch from it. So a stale backlog is dropped rather than sent: only events
    // from the last seven days are ever transmitted, however long consent was withheld.
    if (!(await deps.isCollectionAllowed())) return { sent: 0, remaining: 0 }

    // Prunes events older than seven days as a side effect, then hands back the oldest
    // `ANALYTICS_MAX_BATCH` of what survives — without removing them, because nothing
    // may be dropped until the backend has actually taken it.
    const batch = await deps.takeBatch({ now, limit: ANALYTICS_MAX_BATCH })
    if (batch.length === 0) return { sent: 0, remaining: 0 }

    const installId = await deps.getInstallId()

    let events = batch
    let body = JSON.stringify({ install_id: installId, events })
    while (events.length > 1 && byteLength(body) > MAX_DRAIN_BODY_BYTES) {
      events = events.slice(0, Math.max(1, Math.floor(events.length / 2)))
      body = JSON.stringify({ install_id: installId, events })
    }

    let status: number
    try {
      const res = await deps.fetch(`${deps.baseUrl}/a/e`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The endpoint is unauthenticated by design — it carries no account data, and
        // requiring a token would attach an identity to the one thing built not to
        // have one. `omit` makes that explicit rather than incidental.
        credentials: 'omit',
        body,
      })
      status = res.status
    } catch {
      // The backend is unreachable. The queue HOLDS — that is the whole reason it is
      // durable — and the flush alarm will try again.
      return { sent: 0, remaining: await deps.getQueueSize() }
    }

    if (!shouldDropBatch(status)) {
      return { sent: 0, remaining: await deps.getQueueSize() }
    }

    const remaining = await deps.dropSent(events.length)
    return { sent: events.length, remaining }
  } catch {
    // Storage failure, a malformed queue, anything. Silent by contract — but NOT
    // silently "the queue is empty".
    //
    // The most likely thing to throw here is `dropSent`'s WRITE, after the backend has
    // already answered 204: a storage quota that is full blocks writes while reads keep
    // working. Reporting `remaining: 0` there tells the flusher to CLEAR the retry
    // alarm, so a queue that still has every one of those events in it is left with
    // nothing scheduled to come back for it — it waits for some unrelated save to wake
    // the worker, and if none comes the events sit until the seven-day prune deletes
    // them. Ask the queue instead of assuming; if even that fails, 0 is the old
    // behaviour and no worse.
    return { sent: 0, remaining: await safeQueueSize(deps) }
  }
}

export interface FlushDeps extends DrainDeps {
  /** Arm the one-minute retry alarm — a drain left a remainder. */
  armRetry(): Promise<void>
  /** Disarm it — the queue is empty, so the alarm would be a poll, not a retry. */
  clearRetry(): Promise<void>
}

/**
 * The worker's flush: one drain plus its alarm bookkeeping, behind a SINGLE-FLIGHT
 * guard — the same shape as `runSync`'s `syncInFlight`, and for the same reason.
 *
 * **The defect this exists to close** (measured in the e2e harness, 2026-08-02: two
 * seeded events, an ingest endpoint recovering from a 503, and four events forwarded).
 * `takeBatch` is deliberately a PEEK — events stay in the queue until `dropSent` — which
 * is what AC-106 requires, because nothing may leave the queue before the backend has
 * taken it. The cost of that choice is that two overlapping drains read the SAME head of
 * the queue and neither can see the other, so both send it, both are answered 204, and
 * both are forwarded — twice the requests to our own backend and twice the events offered
 * to the vendor. It is concentrated on RECOVERY, because the two triggers overlap
 * precisely there: a save wakes the worker at the same moment the retry alarm fires, so
 * the periods when the product was least healthy are the ones that cost the most.
 *
 * **What it is NOT is a double count in the dataset, and the note that used to stand here
 * saying so was wrong** (corrected 2026-08-03). Both drains read the same STORED events,
 * and each event's `uuid` was minted once at `track()` time and stored with it, so the two
 * forwards carry identical uuids and the vendor discards the second (AC-106, DD-32).
 * Delivery is lossy and **at-least-once, never at-most-once** — SRS §4.19 and DD-32 both
 * say so in those words — and this overlap is precisely the case that uuid exists for.
 * The guard still earns its place: it halves the requests, and the de-duplication is the
 * vendor's and holds only as far as theirs does (`T-70`).
 *
 * **A second caller returns immediately rather than awaiting the drain in flight.**
 * `runSync` remembers a request that arrived during a pass and runs once more afterwards
 * (a trailing coalesce), and that is right THERE: an outbox op that waits is the user's
 * own card not reaching the cloud. Here it would be wrong twice. Nothing is lost by
 * dropping the request — the events stay queued, and whatever the in-flight drain leaves
 * behind arms the alarm on its own way out, including anything appended while it ran,
 * because `dropSent` re-reads the queue when it computes the remainder. And a trailing
 * re-run would fire a second request immediately after the first, which is the shape
 * this guard exists to prevent.
 *
 * A suppressed call touches NOTHING — it does not arm and does not clear — so it can
 * neither disarm an alarm the in-flight drain is about to need nor leave one armed after
 * the queue empties. Both decisions belong to the drain that actually ran.
 *
 * The guard is per module instance, i.e. per worker lifetime. A `fetch` that never
 * settles would hold it for as long as that worker lives; MV3 evicts an idle worker
 * within seconds, so the wedge cannot outlive the request that caused it.
 */
export function createAnalyticsFlusher(deps: FlushDeps): () => Promise<void> {
  let inFlight = false

  return async function flush(): Promise<void> {
    if (inFlight) return
    inFlight = true
    try {
      const { remaining } = await drainAnalytics(deps)
      if (remaining > 0) {
        await deps.armRetry()
      } else {
        await deps.clearRetry()
      }
    } catch {
      // `drainAnalytics` is written never to throw, and the alarm calls are the worker's
      // own. Swallowed anyway: analytics can never break the product (AC-107), and
      // deliberately without a console line, because a flush runs on every wake and a
      // persistent failure would print on every save the user makes.
    } finally {
      // Always, on every path — a guard that leaks is analytics silently dead for the
      // rest of this worker's life.
      inFlight = false
    }
  }
}
