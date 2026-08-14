// StripeEventsRepository boundary (DD-42, DW-44) — the `stripe_processed_events`
// table. Mirrors profiles-repository.ts: raw-error-throwing; the service layer maps
// to domain errors. This is the ONLY file that imports @supabase/supabase-js for the
// event journal.
//
// THE ORDER OF THE TWO METHODS IS THE DESIGN, not a detail of how they are called:
// the journal is CHECKED before an event is processed and WRITTEN after processing
// has succeeded. Writing it first would be atomic and would be wrong — a transient
// store failure after the row exists returns 503, Stripe redelivers for up to three
// days, the redelivery sees "already processed" and skips, and the status write is
// lost for good. That is the exact failure DW-44 exists to prevent.
//
// Two concurrent copies of one event both pass the check and both process. That is
// safe rather than merely tolerated: both re-read the same Stripe state and write
// the same value, and the monotonic guard in `apply_subscription_status` makes the
// second a no-op. Correctness under concurrency comes from idempotence; this journal
// is what makes a LATER redelivery cost nothing.
//
// No client route reaches this table (C6). RLS is enabled on it with no policy, so
// anon and authenticated can read nothing even if one ever tried.
import type { SupabaseClient } from '@supabase/supabase-js'

export interface StripeEventsRepository {
  wasProcessed(eventId: string): Promise<boolean>
  // Insert-on-conflict-do-nothing. Called AFTER the status write succeeds, never
  // before. The primary key IS the guard, so the loser of a race between two copies
  // of one event is not an error.
  markProcessed(eventId: string, eventType: string): Promise<void>
}

const EVENTS_TABLE = 'stripe_processed_events'

export function createSupabaseStripeEventsRepository(
  client: SupabaseClient,
): StripeEventsRepository {
  return {
    async wasProcessed(eventId) {
      // `maybeSingle()` and not `single()`: "no row" is the ordinary answer here —
      // every first delivery of every event takes that branch — and `single()` turns
      // it into a PostgREST error (PGRST116), which the service would then have to
      // un-classify back into "not a failure". Only `event_id` is selected; nothing
      // else in the row is read by logic.
      const { data, error } = await client
        .from(EVENTS_TABLE)
        .select('event_id')
        .eq('event_id', eventId)
        .maybeSingle()
      // Raw PostgREST error propagates — the SubscriptionService treats a failure to
      // read the journal as a transient store failure (503, Stripe redelivers).
      if (error) throw error
      return data !== null
    },

    async markProcessed(eventId, eventType) {
      // ON CONFLICT DO NOTHING, expressed through supabase-js as an upsert that
      // ignores duplicates (Prefer: resolution=ignore-duplicates). A plain insert
      // would raise 23505 when two concurrent copies of one event both finish, and
      // that race is expected rather than exceptional. `processed_at` is left to the
      // column default so the moment recorded is the database's clock.
      const { error } = await client
        .from(EVENTS_TABLE)
        .upsert(
          { event_id: eventId, event_type: eventType },
          { onConflict: 'event_id', ignoreDuplicates: true },
        )
      if (error) throw error
    },
  }
}
