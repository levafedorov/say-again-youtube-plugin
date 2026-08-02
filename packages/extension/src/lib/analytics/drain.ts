// The drain: the ONE place the extension sends analytics, and the one place the
// install id is read (DD-32).
//
// It runs in the background worker only. A content script POSTing this itself would be
// wrong twice over: a content script on youtube.com is bound by the PAGE's CORS rules
// despite our host permission (measured — it is why `warm-backend.ts` uses
// `mode: 'no-cors'`), and a page can be closed mid-flight, which is exactly the
// durability AC A1.6 asks for. So the content script writes storage and the worker
// sends.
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
 * changes nothing about what the extension does (AC A1.7).
 */
export async function drainAnalytics(deps: DrainDeps): Promise<DrainResult> {
  const now = (deps.now ?? Date.now)()
  try {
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
    // Storage failure, a malformed queue, anything. Silent by contract.
    return { sent: 0, remaining: 0 }
  }
}
