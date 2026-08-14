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

  // Both writers below go through public.apply_subscription_status(...) since
  // DD-42 (DW-44). Two things follow from that and neither is optional:
  //
  //   * `syncedAt` is the moment WE read the subscription from Stripe, on our own
  //     clock — NEVER event.created. The function updates only when the stored
  //     `subscription_synced_at` is null or STRICTLY older, so a concurrent
  //     handler that read Stripe earlier cannot land its write later.
  //   * `matched` and `applied` are DIFFERENT QUESTIONS and both are returned.
  //     `matched` = a profile row exists for the key; its opposite is genuine data
  //     drift. `applied` = the UPDATE changed the row; its opposite means the
  //     incoming stamp lost the strict-`<` comparison, which is the guard working.
  //     A caller that has only `matched` is forced to assume a matched write landed
  //     — and on the checkout arm a write that did NOT apply also did not store the
  //     new stripe_customer_id, because the linkage sits inside the same conditional
  //     UPDATE. Journalling that delivery would leave the person invisible as a
  //     payer for good, so `applied` is what the service journals on.

  // checkout.session.completed (AC2): first checkout resolves the user by
  // client_reference_id and sets BOTH columns — the status mapped from the LIVE
  // subscription + the Stripe customer id that keys every later subscription.*
  // event. Returns whether a profile matched (an unknown user is AC12 data drift
  // the service logs, not a crash) and the customer id the write replaced (a
  // repeat checkout stores a NEW Stripe customer — the service warns so the
  // orphaned still-billing subscription can be reconciled; review 2026-07-07).
  setSubscriptionByUserId(
    userId: string,
    status: string,
    stripeCustomerId: string,
    syncedAt: string,
  ): Promise<{ matched: boolean; applied: boolean; previousCustomerId: string | null }>

  // customer.subscription.updated / .deleted (AC3): resolve the user by the
  // stored stripe_customer_id and set ONLY subscription_status (never the
  // customer id or settings). Returns whether a profile matched so the service
  // can log an unknown customer and return 200 rather than crash (AC12).
  setSubscriptionByStripeCustomerId(
    stripeCustomerId: string,
    status: string,
    syncedAt: string,
  ): Promise<{ matched: boolean; applied: boolean }>
}

// The one row public.apply_subscription_status(...) returns. `matched` is
// row-existence and `applied` is "the update fired" — see the interface comment
// above for why collapsing the two costs a paying customer.
interface ApplySubscriptionStatusRow {
  matched: boolean
  applied: boolean
  previous_customer_id: string | null
}

const APPLY_SUBSCRIPTION_STATUS_FN = 'apply_subscription_status'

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

    async setSubscriptionByUserId(userId, status, stripeCustomerId, syncedAt) {
      // First-checkout write (AC2): both columns, scoped to the user the checkout
      // session referenced (client_reference_id). Since DD-42 the read of the old
      // customer id, the monotonic comparison and the UPDATE all happen inside ONE
      // statement in the database rather than as two round trips from here — so two
      // handlers racing on the same profile cannot both read the pre-write value and
      // cannot land their writes out of order. Only the webhook-owned columns are
      // touched; native_language / hover_to_pause are never named (AC10). Raw
      // PostgREST error propagates; the service maps it.
      const { data, error } = await client.rpc(APPLY_SUBSCRIPTION_STATUS_FN, {
        p_user_id: userId,
        // On THIS arm the customer id is the value to WRITE — the linkage every
        // later customer.subscription.* event resolves through.
        p_stripe_customer_id: stripeCustomerId,
        p_status: status,
        p_synced_at: syncedAt,
      })
      if (error) throw error
      const row = (data as ApplySubscriptionStatusRow[] | null)?.[0]
      // The function always returns exactly one row; an empty result would mean the
      // contract moved under us, and answering "no profile" is the safe reading (the
      // service logs it as data drift and acknowledges rather than crashing).
      if (!row) return { matched: false, applied: false, previousCustomerId: null }
      return {
        matched: row.matched,
        applied: row.applied,
        previousCustomerId: row.previous_customer_id ?? null,
      }
    },

    async setSubscriptionByStripeCustomerId(stripeCustomerId, status, syncedAt) {
      // Later-event write (AC3): resolve the user BY the stored customer id and set
      // ONLY subscription_status (never the customer id / settings, AC10) — passing
      // p_user_id as null is what selects that arm inside the function. The unique
      // partial index on stripe_customer_id (migration 005) keeps the match 0-or-1.
      //
      // matched:false means no profile carries this customer id — data drift the
      // service logs and acknowledges with 200 (AC12), not a crash. It does NOT mean
      // the write was skipped by the monotonic guard: a stale event returns
      // matched:true, applied:false, which is the correct outcome and not something
      // to log at anyone — but it IS something the service must not journal.
      const { data, error } = await client.rpc(APPLY_SUBSCRIPTION_STATUS_FN, {
        p_user_id: null,
        p_stripe_customer_id: stripeCustomerId,
        p_status: status,
        p_synced_at: syncedAt,
      })
      if (error) throw error
      const row = (data as ApplySubscriptionStatusRow[] | null)?.[0]
      return { matched: row?.matched ?? false, applied: row?.applied ?? false }
    },
  }
}
