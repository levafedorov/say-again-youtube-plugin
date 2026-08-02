// The one message analytics sends (AC A1.11, DD-32).
//
// `local:analyticsQueue` has exactly ONE writer — the background worker. Every other
// context (a content script, `auth.html`) scrubs the event, mints its `uuid`, stamps `at`
// and sends this; the worker appends it. From the worker itself `track` appends directly,
// because there it *is* the writer.
//
// Why a message rather than the page writing storage, which is what the first draft of
// DD-32 said: `chrome.storage` has no compare-and-set, so two contexts each read the
// whole array and each write the whole array — and the drain removes sent events **by
// position**. The two orders are not symmetric. A page's stale write can put up to fifty
// already-sent events back on disk to be sent again; the worker's truncating write can
// erase the page's fresh one. What a message costs instead is one event, in the
// milliseconds between the send and the worker's write, and only if the page is destroyed
// inside that window — MV3 *wakes* the worker to deliver a message, so eviction cannot
// lose it and AC A1.6 still holds.
import type { AnalyticsEvent } from '@say-again/shared'

export type AnalyticsSurface = 'watch' | 'dashboard'

export interface AnalyticsTrackMessage {
  type: 'analytics/track'
  /** Already scrubbed, already stamped, already carrying its uuid — the sender ran the
   *  same allowlist from the same file. The worker re-runs it anyway at the door, which
   *  for our own senders is a no-op and is the point: what may be in the queue is then
   *  enforced by the single WRITER, not by every sender having remembered. */
  event: AnalyticsEvent
  /**
   * Present only when the sending context declared one (`setAnalyticsSurface`).
   *
   * This field IS the session rule, rather than a hint about it. A message carrying a
   * surface may stamp `lastActivityAt` and open a `session_started`; a message without one
   * does neither. So "only a surface-declaring context may start a session" stops being a
   * convention every call site has to honour and becomes structural: the worker has no
   * surface to put in a message it never sends.
   */
  surface?: AnalyticsSurface
}

/** Fire and forget by contract: nothing waits for a reply, and there is no reply worth
 *  waiting for. The worker answers the shared listener's `sendResponse(undefined)`. */
export const ANALYTICS_TRACK_MESSAGE = 'analytics/track' as const
