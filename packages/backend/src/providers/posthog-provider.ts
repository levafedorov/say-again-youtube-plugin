// The PostHog boundary (DD §5.2, DD-32). An ordinary provider adapter: the service
// above it knows nothing about PostHog, and this file knows nothing about HTTP routes.
//
// Why a plain `fetch` and not `posthog-node`. The SDK's value is in-process batching
// and lifecycle management, and this backend is the wrong host for both. It runs on
// Cloud Run scaled to zero (DELIVERY §5.4), so `capture()` — which queues in memory
// behind `flushAt` / `flushInterval` — can be frozen or torn down with the batch still
// in it, losing events with no signal. Its escapes are worse than the alternative:
// `captureImmediate()` is one round trip PER EVENT, turning a batch of twelve into
// twelve; `capture()` plus an awaited `flush()` is `POST /batch/` with extra steps; and
// `waitUntil` is a serverless primitive Cloud Run does not provide.
//
// So: our one request maps onto PostHog's one request, and it is AWAITED before the
// route answers the extension. CPU is not guaranteed after a Cloud Run response
// returns, so a fire-and-forget forward would be lost exactly as often as it was
// convenient. It is time-bounded, and a timeout DROPS rather than delays — the client
// is answered 204 either way.
import { randomUUID } from 'node:crypto'

/** One event, already scrubbed and already stamped by the service. */
export interface ForwardedEvent {
  /** PostHog event name. */
  event: string
  /** The anonymous install id — PostHog's `distinct_id`. */
  distinctId: string
  properties: Record<string, string | number | boolean | null>
  /** ISO timestamp; PostHog accepts a past one, which is what makes the durable
   *  client queue land events at the time they happened rather than the time they
   *  arrived. */
  timestamp: string
}

export interface PostHogProvider {
  send(events: ForwardedEvent[]): Promise<void>
}

export interface PostHogProviderDeps {
  apiKey: string
  host: string
  /** Injectable for tests; defaults to the platform fetch. */
  fetch?: typeof globalThis.fetch
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 5_000

export class PostHogForwardError extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'PostHogForwardError'
    this.status = status
  }
}

export function createPostHogProvider(deps: PostHogProviderDeps): PostHogProvider {
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  // Tolerate a trailing slash on the configured host so `https://eu.i.posthog.com/`
  // and `https://eu.i.posthog.com` behave identically.
  const endpoint = `${deps.host.replace(/\/+$/, '')}/batch/`

  return {
    async send(events) {
      if (events.length === 0) return

      const body = JSON.stringify({
        api_key: deps.apiKey,
        batch: events.map((event) => ({
          event: event.event,
          distinct_id: event.distinctId,
          properties: {
            ...event.properties,
            // No person profiles accumulate in PostHog (DD-32). Set in ONE place —
            // here — so it cannot be forgotten on a future event type: an anonymous
            // install id that grew a person profile would be a durable per-person
            // record of exactly the kind AC A1.1 exists to avoid.
            $process_person_profile: false,
            // No GeoIP either, and this one is a direct consequence of not using
            // `posthog-node` (review finding, 2026-08-02). PostHog resolves a location
            // from the IP of whoever posted the batch — and that is OUR Cloud Run
            // instance, never the user's browser, because the whole design routes
            // events through us. Left on, every event would carry the country, region
            // and city of a Google data centre, and a "where are our users" chart would
            // read 100% of one place that is not where anybody is. `posthog-node` v3
            // turns this off by default for exactly this reason; posting the raw batch
            // ourselves means we have to say so ourselves.
            $geoip_disable: true,
          },
          timestamp: event.timestamp,
          // PostHog deduplicates on `uuid`, and this one is FRESH on every forward —
          // which means it deduplicates nothing here. Stated plainly because the
          // opposite is the natural reading and it is wrong: if the same batch is
          // forwarded twice (the client resent it after an ambiguous response, or the
          // browser died between our 204 and the client's own `dropSent`), PostHog sees
          // two different uuids and counts two events. A uuid DERIVED from the event —
          // install id, name, `at`, properties — would make the retry idempotent, at
          // the cost of collapsing two genuinely identical events raised in the same
          // millisecond. That is a decision about the transport's "at-most-once" claim
          // (DD-32, SRS §4.19) and is raised as a finding rather than made here.
          uuid: randomUUID(),
        })),
        sent_at: new Date().toISOString(),
      })

      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      })

      if (!res.ok) {
        // The STATUS only. Never the body and never the payload: this is the one place
        // a careless log line would put the forwarded properties into a second store
        // with a different retention policy.
        throw new PostHogForwardError(`PostHog rejected the batch (HTTP ${res.status})`, res.status)
      }
    },
  }
}
