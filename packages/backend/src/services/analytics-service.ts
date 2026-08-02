// Analytics orchestration (DD §5.1 service layer, DD-32). Vendor-agnostic: it depends
// only on the PostHogProvider interface, so it unit-tests with a mock and never imports
// a vendor SDK.
//
// This is the SECOND of the two enforcement points for AC A1.2, and the reason the
// events take a hop through us at all. It re-applies `scrubProps` — the same function
// the client ran, from the same file — so:
//   * a property no allowlist names is dropped again, from a caller we do not control;
//   * an event name this server does not know is DROPPED, never rejected, so an older
//     or newer client never starts erroring because the other side moved on;
//   * `environment` is stamped HERE, from this process's configuration, after the
//     scrub — a caller cannot set it and cannot override it (AC A1.10).
//
// Nothing it does can fail the request. Every path returns; the route answers 204.
import {
  isAnalyticsEventName,
  scrubProps,
  ENVIRONMENT_PROP,
  UNINSTALL_EVENT_NAME,
  type AnalyticsEnvironment,
  type AnalyticsValue,
  type UninstallReason,
} from '@say-again/shared'
import type { ForwardedEvent, PostHogProvider } from '../providers/posthog-provider.js'

/** The shape the route hands over: envelope-validated, nothing else assumed. */
export interface IngestEvent {
  name: string
  props: Record<string, unknown>
  at: string
}

export interface AnalyticsService {
  ingest(installId: string, events: IngestEvent[]): Promise<void>
  recordUninstall(installId: string, reason: UninstallReason): Promise<void>
}

export interface AnalyticsServiceDeps {
  /**
   * `null` means analytics is UNCONFIGURED — no `POSTHOG_API_KEY` or no `POSTHOG_HOST`.
   * The route still exists, still validates, still scrubs, and still answers 204; it
   * simply forwards nothing. The client must not be able to tell configured from
   * unconfigured, must not retry into a hole, and must not carry a branch for a state
   * only the server can know (AC A1.5).
   */
  provider: PostHogProvider | null
  environment: AnalyticsEnvironment
  logger?: Pick<Console, 'error'>
}

export function createAnalyticsService(deps: AnalyticsServiceDeps): AnalyticsService {
  const logger = deps.logger ?? console

  function stamp(props: Record<string, AnalyticsValue>): Record<string, AnalyticsValue> {
    // Spread FIRST, stamp SECOND: even if a scrubbed record somehow carried the key,
    // the server's own value is what survives. (It cannot — `environment` is on
    // FORBIDDEN_PROP_KEYS and on no event's allowlist — but the ordering is what makes
    // "never overridable by a request" true by construction rather than by argument.)
    return { ...props, [ENVIRONMENT_PROP]: deps.environment }
  }

  async function forward(events: ForwardedEvent[]): Promise<void> {
    if (deps.provider === null || events.length === 0) return
    try {
      await deps.provider.send(events)
    } catch (err) {
      // A failed forward is a lost analytics window and nothing else. The client is
      // answered 204 regardless, because a wedged client queue is a worse outcome
      // (DD-32). Log the error object only — never the events.
      logger.error('[analytics] forward to PostHog failed', err)
    }
  }

  return {
    async ingest(installId, events) {
      const forwarded: ForwardedEvent[] = []

      for (const event of events) {
        // An unknown name is dropped silently — this is the whole reason `/a/e` never
        // answers 4xx for one.
        if (!isAnalyticsEventName(event.name)) continue
        forwarded.push({
          event: event.name,
          distinctId: installId,
          properties: stamp(scrubProps(event.name, event.props)),
          timestamp: event.at,
        })
      }

      await forward(forwarded)
    },

    async recordUninstall(installId, reason) {
      // Recorded as a PostHog event against the install id, NOT as a table: a table
      // would be a second home for analytics data, needing a migration, an access story
      // and its own reporting — and the only interesting question about an uninstall
      // reason is how it joins to that install's other events, which is the one thing
      // PostHog does for free.
      //
      // The event name is minted here and is deliberately not a member of
      // `AnalyticsEventName`: no client can raise it, because the only route to it is a
      // `POST /a/uninstall` body whose `reason` is already a closed enum.
      await forward([
        {
          event: UNINSTALL_EVENT_NAME,
          distinctId: installId,
          properties: stamp({ reason }),
          timestamp: new Date().toISOString(),
        },
      ])
    },
  }
}
