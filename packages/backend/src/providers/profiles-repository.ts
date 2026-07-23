// ProfilesRepository boundary (DD §5.2, §6) — the `profiles` table.
// Mirrors cards-repository.ts: raw-error-throwing; the service layer maps to
// domain errors. This is the ONLY file that imports @supabase/supabase-js for
// profiles.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ProfileMergeRequest, ProfileUpdateRequest } from '@say-again/shared'

// The raw profile row shape a scoped GET reads (Story 3.7). subscription_status
// is read-only from the client — surfaced here, never written by updateProfile.
export interface ProfileRow {
  native_language: string | null
  hover_to_pause: boolean | null
  subscription_status: string
}

export interface ProfilesRepository {
  mergeSettings(userId: string, settings: ProfileMergeRequest): Promise<void>
  getProfile(userId: string): Promise<ProfileRow>
  updateProfile(userId: string, settings: ProfileUpdateRequest): Promise<void>
  // Story 4.3 — internal-only read for the BillingService (POST /billing/portal).
  // Returns the caller's stored Stripe customer id, or null when they never
  // subscribed (the row always exists via the T-37 trigger, so a null column =
  // "never subscribed" → the service maps it to not_found/404, never a crash).
  // This is DELIBERATELY separate from getProfile: stripe_customer_id is
  // webhook-owned + server-internal and is NEVER surfaced via GET /profile /
  // GetProfileResponse (AC10, NFR13). Only the BillingService consumes it.
  getStripeCustomerId(userId: string): Promise<string | null>
  // Story 4.1 — the webhook-owned subscription write path. These are the ONLY
  // writers of subscription_status / stripe_customer_id and are reachable solely
  // from the SubscriptionService (signature-verified webhook). No client route
  // (PATCH /profile, merge) touches them, so 3.7's AC5 holds: the client still
  // cannot write subscription_status.

  // checkout.session.completed (AC2): first checkout resolves the user by
  // client_reference_id and sets BOTH columns — status active + the Stripe
  // customer id that keys every later subscription.* event. Returns whether a
  // profile matched (an unknown user is AC12 data drift the service logs, not a
  // crash) and the customer id the write replaced (a repeat checkout stores a
  // NEW Stripe customer — the service warns so the orphaned still-billing
  // subscription can be reconciled; review 2026-07-07).
  setSubscriptionByUserId(
    userId: string,
    status: string,
    stripeCustomerId: string,
  ): Promise<{ matched: boolean; previousCustomerId: string | null }>

  // customer.subscription.updated / .deleted (AC3): resolve the user by the
  // stored stripe_customer_id and set ONLY subscription_status (never the
  // customer id or settings). Returns whether a profile matched so the service
  // can log an unknown customer and return 200 rather than crash (AC12).
  setSubscriptionByStripeCustomerId(
    stripeCustomerId: string,
    status: string,
  ): Promise<{ matched: boolean }>
}

const PROFILES_TABLE = 'profiles'

export function createSupabaseProfilesRepository(
  client: SupabaseClient,
): ProfilesRepository {
  return {
    async mergeSettings(userId, settings) {
      // Non-destructive fill-null merge (AC5/AC10): a SQL function runs the
      // COALESCE(existing, incoming) UPDATE atomically in one statement scoped
      // to p_user_id — an already-set cloud value wins, a null cloud value is
      // filled. supabase-js `.update()` cannot self-reference a column, so this
      // is done via .rpc() (Task 0). The profiles row always exists (T-37
      // trigger), so this is always an UPDATE. Only native_language /
      // hover_to_pause are touched — subscription_status / stripe_customer_id
      // are webhook-owned and never touched here (AC10, DD §6).
      const { error } = await client.rpc('merge_profile_settings', {
        p_user_id: userId,
        p_native_language: settings.native_language ?? null,
        p_hover_to_pause: settings.hover_to_pause ?? null,
      })
      if (error) throw error
    },

    async getProfile(userId) {
      // Scoped read (AC1/AC6): the row always exists (T-37 trigger creates it on
      // provisioning), so .single() finds exactly one. Only the fields the client
      // may see are selected — stripe_customer_id is never surfaced.
      const { data, error } = await client
        .from(PROFILES_TABLE)
        .select('native_language, hover_to_pause, subscription_status')
        .eq('user_id', userId)
        .single()
      if (error) throw error
      return data as ProfileRow
    },

    async getStripeCustomerId(userId) {
      // Scoped internal read (AC10): only stripe_customer_id, keyed by the authed
      // caller's user id (never a request body — the route reads c.get('userId')).
      // The row always exists (T-37 trigger) so .single() finds exactly one; a null
      // column value means the user never subscribed. Raw PostgREST error
      // propagates — the BillingService maps a transient failure to 503 and is the
      // only consumer. stripe_customer_id is never widened into getProfile.
      const { data, error } = await client
        .from(PROFILES_TABLE)
        .select('stripe_customer_id')
        .eq('user_id', userId)
        .single()
      if (error) throw error
      return (data as { stripe_customer_id: string | null }).stripe_customer_id ?? null
    },

    async updateProfile(userId, settings) {
      // Scoped conventional overwrite (AC5/AC11): ONLY the two settings columns
      // are named — subscription_status / stripe_customer_id are webhook-owned
      // and never touched here (same discipline as mergeSettings). eq('user_id')
      // scopes it to the caller (AC6).
      //
      // PARTIAL semantics (data-loss guard): write ONLY the keys actually present
      // in the body. A field that is `undefined` (not sent) must NOT be coerced to
      // NULL — otherwise a partial/empty PATCH (e.g. the schema-stripped
      // `{ subscription_status }` → `{}`) would wipe the columns the caller never
      // touched. The store sends both, but the endpoint contract must be safe for a
      // partial body too.
      const patch: { native_language?: string | null; hover_to_pause?: boolean } = {}
      if (settings.native_language !== undefined) patch.native_language = settings.native_language
      if (settings.hover_to_pause !== undefined) patch.hover_to_pause = settings.hover_to_pause
      if (Object.keys(patch).length === 0) return // nothing to update — no-op
      const { error } = await client
        .from(PROFILES_TABLE)
        .update(patch)
        .eq('user_id', userId)
      if (error) throw error
    },

    async setSubscriptionByUserId(userId, status, stripeCustomerId) {
      // First-checkout write (AC2): both columns, scoped to the user the
      // checkout session referenced (client_reference_id). The row always exists
      // (T-37 trigger), so this is a deterministic UPDATE — re-processing the same
      // event overwrites to the identical state (idempotent, AC4). Only the two
      // webhook-owned columns are named; native_language / hover_to_pause are
      // never touched (AC10). Raw PostgREST error propagates; the service maps it.
      //
      // The current customer id is read FIRST: an UPDATE cannot report the OLD
      // value, and the service needs it to log an AC12 unknown-user checkout
      // (matched:false) and to flag a repeat checkout that replaces a still-live
      // Stripe customer (review 2026-07-07). No row-existence race: profiles rows
      // are trigger-created and never deleted.
      const { data: existing, error: readError } = await client
        .from(PROFILES_TABLE)
        .select('stripe_customer_id')
        .eq('user_id', userId)
        .maybeSingle()
      if (readError) throw readError
      if (!existing) return { matched: false, previousCustomerId: null }
      const { error } = await client
        .from(PROFILES_TABLE)
        .update({
          subscription_status: status,
          stripe_customer_id: stripeCustomerId,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
      if (error) throw error
      return {
        matched: true,
        previousCustomerId:
          (existing as { stripe_customer_id: string | null }).stripe_customer_id ?? null,
      }
    },

    async setSubscriptionByStripeCustomerId(stripeCustomerId, status) {
      // Later-event write (AC3): resolve the user by the stored customer id and
      // set ONLY subscription_status (never the customer id / settings, AC10).
      // `.select('user_id')` returns the rows the UPDATE actually touched, so an
      // empty result means no profile carries this customer id — a data drift the
      // service logs and acknowledges with 200 (AC12), not a crash. The unique
      // partial index on stripe_customer_id (migration 005) keeps this 0-or-1;
      // even without it, treating "any matched row" as success is correct.
      const { data, error } = await client
        .from(PROFILES_TABLE)
        .update({ subscription_status: status, updated_at: new Date().toISOString() })
        .eq('stripe_customer_id', stripeCustomerId)
        .select('user_id')
      if (error) throw error
      return { matched: (data?.length ?? 0) > 0 }
    },
  }
}
