// CardsRepository boundary (DD §5.2, §6) — the `videos` + `cards` tables.
// Mirrors translations-cache.ts: raw-error-throwing; service layer maps to domain errors.
// This is the ONLY file that imports @supabase/supabase-js for cards.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Card } from '@say-again/shared'

export interface CardsRepository {
  listByUser(userId: string): Promise<Card[]>
  create(userId: string, card: Card): Promise<void>
  deleteByUser(userId: string, id: string): Promise<void>
}

const CARDS_TABLE = 'cards'
const VIDEOS_TABLE = 'videos'

// Postgres unique-violation code — used to treat natural-key conflicts as success (AC2).
const PG_UNIQUE_VIOLATION = '23505'

export function createSupabaseCardsRepository(
  client: SupabaseClient,
): CardsRepository {
  return {
    async listByUser(userId) {
      // Join cards → videos to re-attach video_title/video_url (DD §6: DB is
      // normalized, local cache is denormalized — re-join on read, AC7).
      const { data, error } = await client
        .from(CARDS_TABLE)
        .select(
          'id, platform, video_id, phrase_text, translation, translation_status, translation_lang, timestamp_seconds, created_at, videos!inner(title, url)',
        )
        .eq('user_id', userId)
      if (error) throw error

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (data as any[]).map((row) => ({
        id: row.id,
        platform: row.platform,
        video_id: row.video_id,
        video_title: row.videos.title,
        video_url: row.videos.url,
        phrase_text: row.phrase_text,
        timestamp_seconds: row.timestamp_seconds,
        created_at: row.created_at,
        translation: row.translation,
        translation_status: row.translation_status,
        translation_lang: row.translation_lang,
      })) as Card[]
    },

    async create(userId, card) {
      // Step 1: upsert the video row (refresh title/url on re-capture, AC2).
      // No ignoreDuplicates — we WANT to update title/url on conflict.
      const { error: videoError } = await client.from(VIDEOS_TABLE).upsert(
        {
          platform: card.platform,
          video_id: card.video_id,
          url: card.video_url,
          title: card.video_title,
        },
        { onConflict: 'platform,video_id' },
      )
      if (videoError) throw videoError

      // Step 2: insert the card, then on PK conflict do a scoped UPDATE so a
      // different user can never overwrite ownership (P1 — ownership safety).
      // client-supplied id/created_at are preserved (DD §5.3 — Node does NOT regenerate).
      const { error: insertError } = await client.from(CARDS_TABLE).insert({
        id: card.id,
        user_id: userId,
        platform: card.platform,
        video_id: card.video_id,
        phrase_text: card.phrase_text,
        translation: card.translation,
        translation_status: card.translation_status,
        translation_lang: card.translation_lang,
        timestamp_seconds: card.timestamp_seconds,
        created_at: card.created_at,
      })

      if (insertError) {
        if (insertError.code !== PG_UNIQUE_VIOLATION) throw insertError
        // PK conflict: update only the mutable translation fields for THIS user's card.
        // If the conflicting row belongs to a different user, eq('user_id') matches 0 rows —
        // ownership is preserved (no-op).
        // Natural-key conflict (different id, same phrase+video+timestamp): card.id is not in
        // the DB, so eq('id') also matches 0 rows — idempotent success (AC2).
        const { error: updateError } = await client
          .from(CARDS_TABLE)
          .update({
            translation: card.translation,
            translation_status: card.translation_status,
            translation_lang: card.translation_lang,
          })
          .eq('id', card.id)
          .eq('user_id', userId)
        if (updateError) throw updateError
      }
    },

    async deleteByUser(userId, id) {
      // eq('user_id') enforces AC8 on delete — a caller cannot delete another user's card.
      // An absent row returns no error (absent-for-this-user = success, AC3).
      const { error } = await client
        .from(CARDS_TABLE)
        .delete()
        .eq('id', id)
        .eq('user_id', userId)
      if (error) throw error
    },
  }
}
