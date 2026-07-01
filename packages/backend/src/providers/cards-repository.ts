// CardsRepository boundary (DD §5.2, §6) — the `videos` + `cards` tables.
// Mirrors translations-cache.ts: raw-error-throwing; service layer maps to domain errors.
// This is the ONLY file that imports @supabase/supabase-js for cards.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Card } from '@say-again/shared'

export interface CardsRepository {
  listByUser(userId: string): Promise<Card[]>
  create(userId: string, card: Card): Promise<void>
  bulkCreate(userId: string, cards: Card[]): Promise<void>
  deleteByUser(userId: string, id: string): Promise<void>
}

// Natural-key unique constraint on `cards` (DD §6) — bulk dedup targets it (AC2).
const CARDS_NATURAL_KEY =
  'user_id,platform,video_id,timestamp_seconds,phrase_text'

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

    async bulkCreate(userId, cards) {
      // First-sign-in bulk upload (AC2/AC3). An empty set is a no-op success —
      // never issue a zero-row upsert.
      if (cards.length === 0) return

      // Step 1: upsert all DISTINCT video rows in one call (refresh title/url on
      // conflict — no ignoreDuplicates, same as single create). Dedup by the
      // (platform, video_id) key locally so we don't send the same video twice.
      const videosByKey = new Map<string, { platform: string; video_id: string; url: string; title: string }>()
      for (const card of cards) {
        videosByKey.set(`${card.platform}:${card.video_id}`, {
          platform: card.platform,
          video_id: card.video_id,
          url: card.video_url,
          title: card.video_title,
        })
      }
      const { error: videoError } = await client
        .from(VIDEOS_TABLE)
        .upsert([...videosByKey.values()], { onConflict: 'platform,video_id' })
      if (videoError) throw videoError

      // Step 2: bulk-insert the cards, skipping any already present by the
      // natural key (AC2). ignoreDuplicates → INSERT … ON CONFLICT DO NOTHING,
      // so rows are stored verbatim with the client id/created_at (AC3) or
      // skipped silently against pre-existing rows (a re-run / second device is a
      // clean no-op). Local ids are random (crypto.randomUUID per save), so a
      // re-saved phrase shares the natural key but NOT the id — dedup keys on the
      // natural key, never the id. Collapse any intra-payload natural-key
      // duplicates locally first so the single INSERT never carries two rows that
      // differ only by id (also avoids a PK collision the natural-key arbiter
      // would not catch). user_id is ALWAYS the authed caller (AC7/AC8) — never
      // taken from the card body.
      const cardsByKey = new Map<string, Card>()
      for (const card of cards) {
        const key = `${card.platform}:${card.video_id}:${card.timestamp_seconds}:${card.phrase_text}`
        if (!cardsByKey.has(key)) cardsByKey.set(key, card)
      }
      const { error: cardsError } = await client.from(CARDS_TABLE).upsert(
        [...cardsByKey.values()].map((card) => ({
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
        })),
        { onConflict: CARDS_NATURAL_KEY, ignoreDuplicates: true },
      )
      if (cardsError) throw cardsError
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
