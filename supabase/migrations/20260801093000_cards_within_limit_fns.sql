-- 010_cards_within_limit_fns — the free-tier card cap moves into the database, decided and
-- written under one per-user transaction lock (mvp/dd.md DD-28, DW-50).
--
-- Why: CardsService used to COUNT the caller's cards and then, in a separate round-trip,
-- INSERT. Nothing held the gap between the two, so N parallel `POST /cards` from an account
-- sitting at `card_limit - 1` all read the same count, all passed the check, and all inserted;
-- two parallel bulk uploads could roughly double the cap. The cap is what makes the product
-- paid, so a race that quietly hands out free slots is a money bug, not a tidiness one.
--
-- And it could not be fixed in Node. The backend runs on Cloud Run and scales horizontally
-- (docs/DELIVERY.md §5), so a per-process mutex or promise chain would serialize one instance
-- while the race stayed wide open between instances — a guard that reports success while the
-- hole is still there, which is worse than no guard because it stops anyone looking. The one
-- place every instance shares is Postgres, so the decision has to live here.
--
-- A conditional insert alone is NOT enough either, and this is the trap worth writing down:
-- `insert … select … where (select count(*) …) < p_card_limit` LOOKS atomic because it is one
-- statement, and is wrong. Postgres runs at READ COMMITTED (verified on the dev project:
-- PostgreSQL 17.6, default_transaction_isolation = read committed), so that count reads a
-- snapshot in which a concurrent transaction's not-yet-committed insert does not exist. Two
-- callers at 99 both count 99 and both insert. Only serializing the two callers fixes it —
-- hence the advisory lock, after which plain readable steps become correct again.
--
-- pg_advisory_XACT_lock, never pg_advisory_lock: connections are pooled, so a SESSION-level
-- advisory lock would survive into whatever request next reuses that connection and would
-- wedge the account permanently. The xact variant is released when the transaction ends —
-- and PostgREST runs one request in one transaction — whether it committed, failed or was
-- abandoned. The key is a hash because advisory locks are keyed by bigint; the string prefix
-- namespaces it against any future advisory-lock use in this project.
--
-- A refusal is a RETURN VALUE, never `raise exception`. An exception would reach the
-- repository as an ordinary Postgres error, indistinguishable from an outage, and the service
-- would map it to 503 — which the extension's outbox retries forever, and (because hydration
-- only runs on a FULLY drained outbox) would silently stop that account's cards from syncing
-- down from its other devices. So the single path returns a word and the bulk path returns a
-- count; the service turns the word into 403 limit_reached, outside its store-error catch.
--
-- What this function is deliberately NOT allowed to know: the number 100 and the meaning of
-- `subscription_status`. FREE_CARD_LIMIT keeps its single home in @say-again/shared and the
-- `active → unlimited` rule keeps its single home in ProfilesService.getProfile (T-57); both
-- reach SQL only as `p_card_limit`, where NULL means "no ceiling". Which cards survive an
-- over-cap bulk upload also stays in TypeScript (selectBulkCardsWithinLimit — newest incoming
-- by created_at, dedup by natural key). The database enforces the COUNT and nothing else.
--
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project.
-- Filenames carry the live history's own version keys, and `supabase db push` (run by
-- the deploy button) applies whatever a target project has not seen yet. Applying DDL
-- to a project WITHOUT committing the file here is what caused DW-61 — three migrations
-- went live and were never written down, and for weeks the repo could not rebuild the
-- database with nothing saying so. See docs/DELIVERY.md §5.5.
--
-- STATUS, as of 2026-08-01:
--   * **APPLIED to the DEV project**, deliberately OUTSIDE its migration history. The two
--     bodies were pushed with `execute_sql`, not `apply_migration`, so that dev actually has
--     the functions for the concurrency probe to fire at
--     (packages/backend/scripts/verify-card-limit-atomicity.mts proves nothing against a
--     project where they do not exist) WITHOUT consuming this file's version key. Two
--     consequences, both intended, both worth knowing before you touch this:
--       - dev has the functions but NO `20260801093000` row in
--         `supabase_migrations.schema_migrations`. The next `supabase db push` at dev
--         therefore still sees this migration as unseen and applies it — which is the point:
--         the folder stays the source of truth and the recorded history does not disagree
--         with it, which is precisely the DW-61 shape this avoids.
--       - what is live on dev right now is this body with the COMMENTS STRIPPED, because
--         that is what was pasted. The SQL is identical; the reasoning is not there. These
--         are `create or replace`, so that push overwrites dev with this file verbatim,
--         comments and all, and carries no state across.
--   * **Believed NOT APPLIED to the live (prod) project — and note that this line, unlike
--     the dev one above, was NOT verified from here.** The dev bullet reports what was
--     actually read out of that database; this one does not. The prod project was never
--     queried: the read was refused by the permission classifier and was deliberately not
--     worked around. So it rests on the absence of any deploy of this migration, not on an
--     observation. Settle it, at the moment it actually matters, with the one query in
--     `docs/DELIVERY.md` §9 step 8 — that is what that step is for.
--     If this line is wrong, it is wrong in the SAFE direction: a spare unused function
--     sitting in prod breaks nothing, whereas the opposite claim ("prod already has them")
--     would license deploying the backend ahead of its migration, which is the one failure
--     the DEPLOY ORDER paragraph below exists to prevent. Applying it to prod remains Lev's
--     call at the batch checkpoint; nothing here pre-empts it.
--
-- DEPLOY ORDER: apply this migration BEFORE deploying the backend that calls it. A backend
-- calling a function that does not exist yet gets PGRST202 → 503 → saves stay queued in the
-- client outbox until the function appears, then flush (self-healing, but no card reaches the
-- cloud in the meantime). Applying it EARLY is safe: it is additive — a new pair of functions,
-- no column, index or constraint touched — so the currently-deployed backend is unaffected,
-- and a rollback to a backend that does not call them leaves them harmlessly unused.
--
-- Deadlock ordering is fixed and shallow: advisory lock (per user) → `videos` rows in
-- ascending (platform, video_id) order → `cards` rows. Two transactions can meet only on
-- `videos`, and both approach it in the same order. Should 40P01 ever occur it is a store
-- error → 503 → retried, which is the correct outcome for a genuinely transient failure.
--
-- Two functions rather than one: PostgREST does not support overloaded functions, and the two
-- paths genuinely disagree — the single path must UPDATE an existing own card's translation
-- and still answer 'stored', the bulk path must leave existing rows untouched; the single
-- path's idempotency carve-out keys on `id`, the bulk path's dedup keys on the natural key;
-- and a count of 0 from the bulk path cannot distinguish "refused for the cap" from "stored
-- nothing because it was all already there" (DD-28).


-- ---------------------------------------------------------------------------------------
-- Single save: POST /cards
-- ---------------------------------------------------------------------------------------
-- SECURITY INVOKER (the default, stated explicitly on purpose): this function must never be
-- a way around row-level security. It carries no privileges of its own — the backend calls
-- it with the service role, and EXECUTE is granted to that role only (see the grants below).
-- `search_path = ''` pins name resolution so the body can never be redirected at a shadowing
-- schema; every object it touches is schema-qualified. (`pg_catalog` is searched implicitly
-- and first even with an empty search_path, which is what lets the unqualified `now()`,
-- `jsonb_to_record()`, `hashtextextended()` and `pg_advisory_xact_lock()` resolve — migration
-- 009 already relies on this for `now()`.)
create or replace function public.create_card_within_limit(
  p_user_id    uuid,
  p_card       jsonb,
  p_card_limit integer
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  -- The payload expanded ONCE, so the column list appears once in this body.
  c       record;
  v_count integer;
begin
  -- Serialize this account's saves against each other. Taken UNCONDITIONALLY — including
  -- when p_card_limit is null (a pro account) — so there is one code path, and so a
  -- subscription that changes mid-flight cannot be decided by two interleaved requests.
  -- Different users never wait on each other, except for the rare pair whose ids hash to
  -- the same bigint; a collision costs a brief wait and cannot cost correctness, because
  -- every read and write below is still scoped by user_id.
  perform pg_advisory_xact_lock(hashtextextended('sayagain.cards_limit:' || p_user_id::text, 0));

  select * into c
    from jsonb_to_record(p_card) as x(
      id                 uuid,
      platform           text,
      video_id           text,
      video_url          text,
      video_title        text,
      phrase_text        text,
      translation        text,
      translation_status text,
      translation_lang   text,
      timestamp_seconds  numeric,
      phrase_end_seconds double precision,
      created_at         timestamptz,
      srs_due_at         timestamptz,
      srs_interval_days  double precision,
      srs_ease           double precision,
      srs_reps           integer,
      srs_reviewed_at    timestamptz
    );

  -- p_card_limit null = unlimited: no counting at all.
  if p_card_limit is not null then
    -- The idempotent-re-save carve-out, carried over id-for-id from the TypeScript it
    -- replaces (AC13): a re-save of a card this user ALREADY owns writes no new row, so it
    -- must be allowed even at exactly the cap. NESTED ifs rather than one `and` chain on
    -- purpose — plpgsql does not short-circuit, and the count must stay genuinely skippable
    -- for a re-save. Keying on `id` rather than the natural key is deliberate: it is AC13's
    -- literal predicate, and it leaves the known narrower gap (a re-save of the same phrase
    -- under a DIFFERENT id, still refused at the cap) exactly as wide as it already is —
    -- DW-5. This migration neither closes nor widens it.
    if not exists (select 1 from public.cards where user_id = p_user_id and id = c.id) then
      select count(*) into v_count from public.cards where user_id = p_user_id;
      if v_count >= p_card_limit then
        -- Refused, and NOTHING has been written: not the card, not even the videos row.
        -- A returned word, not an exception (see the header).
        return 'limit_reached';
      end if;
    end if;
  end if;

  -- Refresh title/url on re-capture. The WHERE on the DO UPDATE saves a pointless
  -- `updated_at` bump (and the dead row version that goes with it) when nothing about the
  -- video actually changed. It does NOT save a row lock — measured on dev: after an
  -- `on conflict do update … where <false>` the conflicting row's `xmax` is already the
  -- current transaction, because the row is locked BEFORE the WHERE is evaluated. Do not
  -- read this clause as concurrency protection.
  --
  -- What actually keeps two concurrent uploads from deadlocking on `videos` is the FIXED
  -- traversal order, and nothing else: advisory lock (per user) → `videos` ascending by
  -- (platform, video_id) → `cards`. That is why the `order by` in the bulk path below is
  -- load-bearing and must not be deleted as cosmetic.
  insert into public.videos (platform, video_id, url, title)
  values (c.platform, c.video_id, c.video_url, c.video_title)
  on conflict (platform, video_id) do update
     set url        = excluded.url,
         title      = excluded.title,
         updated_at = now()
   where public.videos.url   is distinct from excluded.url
      or public.videos.title is distinct from excluded.title;

  -- UPDATE-then-INSERT reproduces the previous insert → 23505 → scoped-UPDATE dance exactly,
  -- and is safe as two statements ONLY because the advisory lock is held.
  --   * this user's own card, same id  → the UPDATE matches it, no insert, 'stored'
  --   * a genuinely new card           → the UPDATE matches nothing, the INSERT writes it
  --   * same phrase under another id   → the UPDATE matches nothing, the INSERT hits the
  --                                      natural-key index and does nothing → silent success
  --   * ANOTHER user's card, same id   → user_id scoping means the UPDATE matches nothing,
  --                                      and the INSERT hits the primary key and does
  --                                      nothing → ownership is preserved, never overwritten
  -- Only the mutable translation fields are touched: a re-save must not roll an SRS schedule
  -- back (only POST /cards/:id/review writes those, conditionally — DD-26).
  -- `updated_at` has a default but no trigger, so it is set here or it goes stale.
  update public.cards
     set translation        = c.translation,
         translation_status = c.translation_status,
         translation_lang   = c.translation_lang,
         updated_at         = now()
   where id      = c.id
     and user_id = p_user_id;

  if not found then
    -- user_id is ALWAYS p_user_id, never read out of the payload (AC7/AC8) — the payload has
    -- no user_id key at all. id and created_at ARE the client's and are preserved as-is, so a
    -- card keeps its identity across devices (DD §5.3).
    -- NO conflict target on purpose: this one clause must absorb BOTH the primary key and the
    -- natural-key unique index, and naming either would leave the other raising 23505.
    insert into public.cards (
      id, user_id, platform, video_id, phrase_text,
      translation, translation_status, translation_lang,
      timestamp_seconds, phrase_end_seconds, created_at,
      srs_due_at, srs_interval_days, srs_ease, srs_reps, srs_reviewed_at
    )
    values (
      c.id, p_user_id, c.platform, c.video_id, c.phrase_text,
      c.translation, c.translation_status, c.translation_lang,
      c.timestamp_seconds, c.phrase_end_seconds, c.created_at,
      c.srs_due_at, c.srs_interval_days, c.srs_ease, c.srs_reps, c.srs_reviewed_at
    )
    on conflict do nothing;
  end if;

  return 'stored';
end;
$$;

comment on function public.create_card_within_limit(uuid, jsonb, integer) is
  'Stores one card for p_user_id, but only if the account is within p_card_limit — the count and the write happen under one per-user advisory transaction lock, so concurrent saves cannot both pass the check (DD-28). p_card_limit NULL means unlimited. Returns ''stored'' (including for an idempotent re-save of a card the user already owns) or ''limit_reached''; a refusal writes nothing and is never an exception, because an exception would be reported to the client as a retryable 503. Called by the backend as service_role via PostgREST rpc.';

-- Only the backend (service role) may call this. anon/authenticated go through the HTTP API,
-- which resolves the user id from the verified JWT — they must not be able to pass an
-- arbitrary p_user_id straight to the database, and certainly not an arbitrary p_card_limit.
-- (Row-level security on public.cards already constrains them, since this function is
-- SECURITY INVOKER; the revoke is defence in depth.)
revoke all on function public.create_card_within_limit(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.create_card_within_limit(uuid, jsonb, integer) to service_role;


-- ---------------------------------------------------------------------------------------
-- First-sign-in bulk upload: POST /cards/bulk
-- ---------------------------------------------------------------------------------------
-- Same lock, same rules. The candidates arrive ALREADY ordered and trimmed by the caller's
-- policy (newest incoming first, dedup'd by natural key — selectBulkCardsWithinLimit), and
-- the array's own order is the only thing that tells this function which cards matter most.
-- It stores the longest prefix that still fits and returns how many rows it actually wrote.
create or replace function public.bulk_create_cards_within_limit(
  p_user_id    uuid,
  p_cards      jsonb,
  p_card_limit integer
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count     integer;
  -- Left NULL for the unlimited case on purpose: `limit null` is "no ceiling".
  v_remaining integer;
  -- The positions in p_cards that survive the count check, in array order.
  v_ords      bigint[];
  v_stored    integer;
begin
  -- Unconditional, exactly as in create_card_within_limit — see its comment.
  perform pg_advisory_xact_lock(hashtextextended('sayagain.cards_limit:' || p_user_id::text, 0));

  if p_card_limit is not null then
    select count(*) into v_count from public.cards where user_id = p_user_id;
    v_remaining := p_card_limit - v_count;
    if v_remaining <= 0 then
      return 0;
    end if;
  end if;

  -- Decide WHICH candidates fit, once, and remember only their positions. Candidates whose
  -- natural key is already stored consume no slot (they would be absorbed by the unique index
  -- anyway). `limit v_remaining` with v_remaining NULL imposes no ceiling.
  --
  -- `with ordinality` cannot carry a column definition list of its own, which is why the
  -- function call is wrapped in `rows from (…)` — the plain
  -- `jsonb_to_recordset(…) with ordinality as t(…)` spelling is a syntax error.
  select array_agg(ord order by ord) into v_ords from (
    select t.ord
      from rows from (
             jsonb_to_recordset(p_cards) as (
               id                 uuid,
               platform           text,
               video_id           text,
               video_url          text,
               video_title        text,
               phrase_text        text,
               translation        text,
               translation_status text,
               translation_lang   text,
               timestamp_seconds  numeric,
               phrase_end_seconds double precision,
               created_at         timestamptz,
               srs_due_at         timestamptz,
               srs_interval_days  double precision,
               srs_ease           double precision,
               srs_reps           integer,
               srs_reviewed_at    timestamptz
             )
           ) with ordinality as t(
             id, platform, video_id, video_url, video_title, phrase_text,
             translation, translation_status, translation_lang, timestamp_seconds,
             phrase_end_seconds, created_at, srs_due_at, srs_interval_days, srs_ease,
             srs_reps, srs_reviewed_at, ord
           )
     where not exists (
             select 1
               from public.cards x
              where x.user_id           = p_user_id
                and x.platform          = t.platform
                and x.video_id          = t.video_id
                and x.timestamp_seconds = t.timestamp_seconds
                and x.phrase_text       = t.phrase_text
           )
     order by t.ord
     limit v_remaining
  ) s;

  -- Nothing survived (empty payload, or every candidate was already stored).
  if v_ords is null then
    return 0;
  end if;

  -- Only the videos of the cards we are about to write, one row per (platform, video_id).
  -- `order by t.platform, t.video_id` is deliberate deadlock hygiene, not cosmetics: two bulk
  -- uploads that share videos must approach those rows in the same order. `t.ord desc` is
  -- only a tiebreaker inside a group, so the LAST occurrence in the payload supplies the
  -- title/url — matching the Map-overwrite semantics of the TypeScript this replaces.
  insert into public.videos (platform, video_id, url, title)
  select distinct on (t.platform, t.video_id)
         t.platform, t.video_id, t.video_url, t.video_title
    from rows from (
           jsonb_to_recordset(p_cards) as (
             id                 uuid,
             platform           text,
             video_id           text,
             video_url          text,
             video_title        text,
             phrase_text        text,
             translation        text,
             translation_status text,
             translation_lang   text,
             timestamp_seconds  numeric,
             phrase_end_seconds double precision,
             created_at         timestamptz,
             srs_due_at         timestamptz,
             srs_interval_days  double precision,
             srs_ease           double precision,
             srs_reps           integer,
             srs_reviewed_at    timestamptz
           )
         ) with ordinality as t(
           id, platform, video_id, video_url, video_title, phrase_text,
           translation, translation_status, translation_lang, timestamp_seconds,
           phrase_end_seconds, created_at, srs_due_at, srs_interval_days, srs_ease,
           srs_reps, srs_reviewed_at, ord
         )
   where t.ord = any(v_ords)
   order by t.platform, t.video_id, t.ord desc
  on conflict (platform, video_id) do update
     set url        = excluded.url,
         title      = excluded.title,
         updated_at = now()
   where public.videos.url   is distinct from excluded.url
      or public.videos.title is distinct from excluded.title;

  -- The cards themselves, in the payload's own order. user_id is ALWAYS p_user_id (AC7/AC8);
  -- id and created_at are the client's and are preserved (DD §5.3). NO conflict target, for
  -- the same reason as in the single path: this clause must absorb both the primary key and
  -- the natural-key index, and it is what makes a re-run of the first-sign-in upload (or a
  -- second device doing it at the same time) a clean no-op instead of an error.
  insert into public.cards (
    id, user_id, platform, video_id, phrase_text,
    translation, translation_status, translation_lang,
    timestamp_seconds, phrase_end_seconds, created_at,
    srs_due_at, srs_interval_days, srs_ease, srs_reps, srs_reviewed_at
  )
  select t.id, p_user_id, t.platform, t.video_id, t.phrase_text,
         t.translation, t.translation_status, t.translation_lang,
         t.timestamp_seconds, t.phrase_end_seconds, t.created_at,
         t.srs_due_at, t.srs_interval_days, t.srs_ease, t.srs_reps, t.srs_reviewed_at
    from rows from (
           jsonb_to_recordset(p_cards) as (
             id                 uuid,
             platform           text,
             video_id           text,
             video_url          text,
             video_title        text,
             phrase_text        text,
             translation        text,
             translation_status text,
             translation_lang   text,
             timestamp_seconds  numeric,
             phrase_end_seconds double precision,
             created_at         timestamptz,
             srs_due_at         timestamptz,
             srs_interval_days  double precision,
             srs_ease           double precision,
             srs_reps           integer,
             srs_reviewed_at    timestamptz
           )
         ) with ordinality as t(
           id, platform, video_id, video_url, video_title, phrase_text,
           translation, translation_status, translation_lang, timestamp_seconds,
           phrase_end_seconds, created_at, srs_due_at, srs_interval_days, srs_ease,
           srs_reps, srs_reviewed_at, ord
         )
   where t.ord = any(v_ords)
   order by t.ord
  on conflict do nothing;

  get diagnostics v_stored = row_count;
  return v_stored;
end;
$$;

comment on function public.bulk_create_cards_within_limit(uuid, jsonb, integer) is
  'Stores as many of p_cards as fit under p_card_limit for p_user_id, counting and writing under one per-user advisory transaction lock (DD-28). p_card_limit NULL means unlimited. The array order IS the priority order — the caller has already sorted and trimmed by policy — and candidates already stored under the natural key consume no slot. Returns how many rows were actually written; storing fewer than asked is a normal outcome, never an error. Called by the backend as service_role via PostgREST rpc.';

revoke all on function public.bulk_create_cards_within_limit(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.bulk_create_cards_within_limit(uuid, jsonb, integer) to service_role;
