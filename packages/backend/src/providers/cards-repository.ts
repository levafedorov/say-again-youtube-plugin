// CardsRepository boundary (DD §5.2, §6) — the `videos` + `cards` tables.
// Mirrors translations-cache.ts: raw-error-throwing; service layer maps to domain errors.
// This is the ONLY file that imports @supabase/supabase-js for cards.
import type { SupabaseClient } from '@supabase/supabase-js'
import { withSrsDefaults, type Card, type ReviewRequest } from '@say-again/shared'

export interface CardsRepository {
  listByUser(userId: string): Promise<Card[]>
  create(userId: string, card: Card): Promise<void>
  bulkCreate(userId: string, cards: Card[]): Promise<void>
  deleteByUser(userId: string, id: string): Promise<void>
  // Story 4.2 (AC5/AC13): the free/anon 100-card backstop. `countByUser` gives the
  // current stored count; `existsForUser` lets the service tell a genuine new insert
  // (enforce the limit) from an idempotent re-save of an already-stored card (allow,
  // preserving Story 3.4 idempotency). Both are cheap head-only count queries.
  countByUser(userId: string): Promise<number>
  existsForUser(userId: string, id: string): Promise<boolean>
  // Epic 12 (DD-26): record one rating's resulting SRS state, CONDITIONALLY — the
  // last-write-wins comparison happens in the database, not in application code, so
  // two devices racing cannot both "win" between a read and a write.
  applyReview(userId: string, id: string, state: ReviewRequest): Promise<void>
}

// Natural-key unique constraint on `cards` (DD §6) — bulk dedup targets it (AC2).
const CARDS_NATURAL_KEY =
  'user_id,platform,video_id,timestamp_seconds,phrase_text'

// Epic 12 (DD-24): the five scheduling columns, normalised so a pre-Epic-12 client
// (which sends none of them) still stores a card that is due immediately rather than
// one with NULL columns. Deliberately NOT part of the PK-conflict UPDATE in create():
// a re-save must not roll a schedule back — only POST /cards/:id/review writes these
// on an existing row, and it does so conditionally (DD-26).
function srsColumns(card: Card) {
  const c = withSrsDefaults(card)
  return {
    srs_due_at: c.srs_due_at,
    srs_interval_days: c.srs_interval_days,
    srs_ease: c.srs_ease,
    srs_reps: c.srs_reps,
    srs_reviewed_at: c.srs_reviewed_at,
  }
}

const CARDS_TABLE = 'cards'
const VIDEOS_TABLE = 'videos'

// Epic 12 (DD-26): the database function that performs the conditional rating UPDATE —
// defined in migration 009, which must be applied BEFORE this backend is deployed (an
// absent function answers PGRST202, which the service reports as a retryable 503).
const APPLY_REVIEW_FN = 'apply_card_review'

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
          'id, platform, video_id, phrase_text, translation, translation_status, translation_lang, timestamp_seconds, phrase_end_seconds, created_at, srs_due_at, srs_interval_days, srs_ease, srs_reps, srs_reviewed_at, videos!inner(title, url)',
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
        phrase_end_seconds: row.phrase_end_seconds,
        created_at: row.created_at,
        translation: row.translation,
        translation_status: row.translation_status,
        translation_lang: row.translation_lang,
        // Epic 12 (DD-24): SRS state travels with the card, so hydration carries the
        // schedule and the client can merge it by rating timestamp (DD-26).
        srs_due_at: row.srs_due_at,
        srs_interval_days: row.srs_interval_days,
        srs_ease: row.srs_ease,
        srs_reps: row.srs_reps,
        srs_reviewed_at: row.srs_reviewed_at,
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
        phrase_end_seconds: card.phrase_end_seconds ?? null,
        created_at: card.created_at,
        ...srsColumns(card),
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
          phrase_end_seconds: card.phrase_end_seconds ?? null,
          created_at: card.created_at,
          ...srsColumns(card),
        })),
        { onConflict: CARDS_NATURAL_KEY, ignoreDuplicates: true },
      )
      if (cardsError) throw cardsError
    },

    async countByUser(userId) {
      // Head-only exact count (no rows returned — cheap). `count` is null on an
      // empty/absent result; coerce to 0. Raw PostgREST error is thrown for the
      // service to map (mirrors the other methods).
      const { count, error } = await client
        .from(CARDS_TABLE)
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
      if (error) throw error
      return count ?? 0
    },

    async existsForUser(userId, id) {
      // Membership probe for the idempotent-re-save carve-out (AC13): does THIS
      // user already own a card with this id? Head-only count scoped to the PK +
      // owner — matches 0 or 1 row. eq('user_id') keeps it ownership-scoped so a
      // different user's id never counts as "already stored".
      const { count, error } = await client
        .from(CARDS_TABLE)
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('id', id)
      if (error) throw error
      return (count ?? 0) > 0
    },

    async applyReview(userId, id, state) {
      // The whole conditional UPDATE lives in the database (migration 009): scoped to the
      // caller's own card (so it can neither touch another user's row nor resurrect a
      // deleted one) AND to a strictly newer rating timestamp. Zero rows affected is a
      // legitimate outcome — the caller treats it as success (DD-26).
      //
      // Why an RPC rather than the PostgREST query builder: the "newer than the stored
      // one" half of that predicate has no builder form — `srs_reviewed_at is null OR
      // srs_reviewed_at < <incoming>` can only be written as an `or=(…)` filter STRING, and
      // in that syntax a comma separates conditions. Interpolating a caller-supplied value
      // into it meant the value could append conditions of its own and defeat the guard,
      // and any value Postgres could not read as a timestamp killed the whole statement
      // (see the header of migration 009 for the full reasoning and why it was never
      // exploitable in practice). Passed as rpc arguments these are real bound parameters
      // of declared SQL types — nothing is assembled from strings, and a value that is not
      // a timestamp comes back as a Postgres data exception the service turns into a 400
      // instead of a retry-forever 503.
      //
      // `updated_at` is refreshed inside the function (it has a default but no trigger),
      // so it is deliberately absent from the arguments here.
      const { error } = await client.rpc(APPLY_REVIEW_FN, {
        p_card_id: id,
        p_user_id: userId,
        p_due_at: state.srs_due_at,
        p_interval_days: state.srs_interval_days,
        p_ease: state.srs_ease,
        p_reps: state.srs_reps,
        p_reviewed_at: state.srs_reviewed_at,
      })
      if (error) throw error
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
