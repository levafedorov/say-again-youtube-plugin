// ProfilesRepository boundary (DD §5.2, §6) — the `profiles` table.
// Mirrors cards-repository.ts: raw-error-throwing; the service layer maps to
// domain errors. This is the ONLY file that imports @supabase/supabase-js for
// profiles. Story 3.7 will extend this interface with getProfile/updateProfile.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ProfileMergeRequest } from '@say-again/shared'

export interface ProfilesRepository {
  mergeSettings(userId: string, settings: ProfileMergeRequest): Promise<void>
}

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
  }
}
