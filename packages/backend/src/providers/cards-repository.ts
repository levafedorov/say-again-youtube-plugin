// CardsRepository boundary (DD §5.2, §6) — the `videos` + `cards` tables.
// Mirrors translations-cache.ts: raw-error-throwing; service layer maps to domain errors.
// This is the ONLY file that imports @supabase/supabase-js for cards.
import type { SupabaseClient } from '@supabase/supabase-js'
import { withSrsDefaults, type Card, type ReviewRequest } from '@say-again/shared'

export interface CardsRepository {
  listByUser(userId: string): Promise<Card[]>
  /**
   * DD-28 (DW-50): insert `card` for `userId` only if the account is within `cardLimit`,
   * deciding and inserting inside ONE database call — one transaction, holding a per-user
   * advisory lock — so concurrent callers cannot both pass the check. The previous
   * count-here-then-insert-there shape let N parallel saves from an account at the cap all
   * read the same count and all succeed.
   * `cardLimit === null` means unlimited (no counting at all).
   * Returns `'stored'` when the row was written (including an idempotent re-save of a card
   * the user already owns) and `'limit_reached'` when it was refused for the cap.
   * Throws the raw store error for the service to map, like every other member.
   */
  createWithinLimit(
    userId: string,
    card: Card,
    cardLimit: number | null,
  ): Promise<'stored' | 'limit_reached'>
  /**
   * Same rule for the first-sign-in bulk upload: `candidates` arrive ALREADY ordered and
   * trimmed by the caller's policy (newest incoming first, dedup'd by natural key —
   * `selectBulkCardsWithinLimit`, which stays the single definition site of WHICH cards
   * survive). The database stores the longest prefix that still fits under the lock and
   * returns how many rows it actually wrote. Storing fewer than asked is a normal outcome,
   * not an error.
   */
  bulkCreateWithinLimit(
    userId: string,
    candidates: Card[],
    cardLimit: number | null,
  ): Promise<number>
  deleteByUser(userId: string, id: string): Promise<void>
  // Epic 12 (DD-26): record one rating's resulting SRS state, CONDITIONALLY — the
  // last-write-wins comparison happens in the database, not in application code, so
  // two devices racing cannot both "win" between a read and a write.
  applyReview(userId: string, id: string, state: ReviewRequest): Promise<void>
}

// Epic 12 (DD-24): the five scheduling columns, normalised so a pre-Epic-12 client
// (which sends none of them) still stores a card that is due immediately rather than
// one with NULL columns. These columns are NOT NULL DEFAULT on the table, and a key
// MISSING from the jsonb payload arrives at the insert as an explicit NULL, which a
// column default does not rescue (it would be a 23502) — so they are always sent.
// Deliberately NOT part of the re-save UPDATE inside create_card_within_limit: a re-save
// must not roll a schedule back — only POST /cards/:id/review writes these on an existing
// row, and it does so conditionally (DD-26).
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

// The single home for the card's column list on the write paths. Both write members send
// exactly this shape, and the database functions expand it with a matching column
// definition list. Note what is NOT here: `user_id`. The functions always use their
// `p_user_id` argument, which is the authenticated caller — ownership can never be taken
// from the request body (AC7/AC8). `id` and `created_at` ARE the client's and are preserved
// as-is (DD §5.3 — Node does not regenerate them). `video_url`/`video_title` ride along for
// the `videos` upsert the functions perform in the same transaction.
function cardPayload(card: Card) {
  return {
    id: card.id,
    platform: card.platform,
    video_id: card.video_id,
    video_url: card.video_url,
    video_title: card.video_title,
    phrase_text: card.phrase_text,
    translation: card.translation,
    translation_status: card.translation_status,
    translation_lang: card.translation_lang,
    timestamp_seconds: card.timestamp_seconds,
    phrase_end_seconds: card.phrase_end_seconds ?? null,
    created_at: card.created_at,
    ...srsColumns(card),
  }
}

const CARDS_TABLE = 'cards'

// Epic 12 (DD-26): the database function that performs the conditional rating UPDATE —
// defined in migration 009, which must be applied BEFORE this backend is deployed (an
// absent function answers PGRST202, which the service reports as a retryable 503).
const APPLY_REVIEW_FN = 'apply_card_review'

// DD-28 (DW-50): the two functions that decide the card limit and perform the write in one
// transaction, under a per-user advisory lock. Defined in migration
// 20260801093000_cards_within_limit_fns.sql, which — exactly like migration 009 — must be
// applied BEFORE this backend is deployed. Two names rather than one overload: PostgREST
// cannot address overloaded functions.
const CREATE_WITHIN_LIMIT_FN = 'create_card_within_limit'
const BULK_CREATE_WITHIN_LIMIT_FN = 'bulk_create_cards_within_limit'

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

    async createWithinLimit(userId, card, cardLimit) {
      // The whole thing — take the per-user lock, count, decide, upsert the video, write the
      // card — happens inside the function (DD-28). There is no window between the count and
      // the insert for a concurrent save to slip through, which is exactly the window DW-50
      // recorded: the backend runs on more than one instance, so this could not be closed in
      // Node at all.
      //
      // A refusal comes back as the STRING 'limit_reached', never as an error. That
      // distinction is the point: an exception from the database is indistinguishable from an
      // outage, the service would map it to 503, and the extension's outbox retries a 503
      // forever — so a legitimately-refused card would be retried until the end of time and
      // (because hydration only runs on a fully drained outbox) would stall that account's
      // whole down-sync.
      const { data, error } = await client.rpc(CREATE_WITHIN_LIMIT_FN, {
        p_user_id: userId,
        p_card: cardPayload(card),
        p_card_limit: cardLimit,
      })
      if (error) throw error
      return data as 'stored' | 'limit_reached'
    },

    async bulkCreateWithinLimit(userId, candidates, cardLimit) {
      // An empty set is a no-op success — never issue a zero-row call.
      if (candidates.length === 0) return 0

      // The ARRAY ORDER is the priority order: the service has already sorted (newest
      // incoming by created_at) and dedup'd by natural key, and the function stores the
      // longest prefix that fits under the lock. It returns how many it wrote, which may be
      // fewer than asked — a concurrent upload from another device may have taken the
      // remaining slots between the service's read and this call, which is precisely the
      // race this replaces.
      const { data, error } = await client.rpc(BULK_CREATE_WITHIN_LIMIT_FN, {
        p_user_id: userId,
        p_cards: candidates.map(cardPayload),
        p_card_limit: cardLimit,
      })
      if (error) throw error
      return data as number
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
