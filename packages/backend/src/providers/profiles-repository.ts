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
  }
}
