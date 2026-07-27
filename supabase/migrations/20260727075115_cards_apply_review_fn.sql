-- 009_cards_apply_review_fn — the last-write-wins rating UPDATE moves into the database
-- (mvp/dd.md DD-26, Epic 12, FR40).
--
-- Why: applyReview() used to express the "only accept a rating NEWER than the stored one"
-- guard as a PostgREST `or=(...)` filter assembled by interpolating the caller-supplied
-- `srs_reviewed_at` into a string. In that syntax a comma separates conditions, so a value
-- carrying one appends conditions of its own and could defeat the guard; and any value
-- Postgres cannot read as a timestamp made the whole statement fail, which CardsService
-- reported as a transient 503 — a code the extension retries forever, so a single bad
-- rating would sit in the outbox and (because hydration only runs on a FULLY drained
-- outbox) silently stop that account's cards from syncing down from its other devices.
-- Not exploitable as shipped — the row scope `user_id = …` is a separate ANDed filter, so
-- an injected condition could never reach another user's cards, and the shipped client
-- always sends a real ISO timestamp — so this is hardening plus the robustness fix
-- (review, 2026-07-26).
--
-- With the comparison inside a function, `p_reviewed_at` is a real bound parameter of type
-- timestamptz: there is no string left to inject into, and a value that is not a timestamp
-- is rejected by Postgres as a data exception (SQLSTATE class 22), which CardsService maps
-- to validation_failed (400) rather than a retry-forever 503.
--
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project.
-- Filenames carry the live history's own version keys, and `supabase db push` (run by
-- the deploy button) applies whatever a target project has not seen yet. Applying DDL
-- to a project WITHOUT committing the file here is what caused DW-61 — three migrations
-- went live and were never written down, and for weeks the repo could not rebuild the
-- database with nothing saying so. See docs/DELIVERY.md §5.5.
--
-- STATUS: **APPLIED to the live project 2026-07-27**, on Lev's explicit instruction, ahead
-- of the backend that calls it. Verified afterwards: `security invoker`, `search_path`
-- pinned empty, EXECUTE granted to `service_role` only (anon/authenticated revoked), and a
-- call against ids that cannot exist returns quietly rather than erroring. Do not re-apply
-- as a matter of course — it is `create or replace`, so a re-run is harmless, but the live
-- history is the record.
--
-- DEPLOY ORDER (satisfied for the live project, still true for any FRESH environment):
-- apply this migration BEFORE deploying the backend that calls it. A backend calling a
-- function that does not exist yet gets PGRST202 → 503 → ratings stay queued in the client
-- outbox until the function appears, then flush (self-healing, but no rating reaches the
-- cloud in the meantime).
--
-- Additive only: no column, index or constraint is touched, so dedup / idempotent re-save /
-- the bulk overflow policy are unaffected. Re-runnable (`create or replace`).

-- SECURITY INVOKER (the default, stated explicitly on purpose): this function must never be
-- a way around row-level security. It carries no privileges of its own — the backend calls
-- it with the service role, and EXECUTE is granted to that role only (see the grants below).
-- `search_path = ''` pins name resolution so the body can never be redirected at a shadowing
-- schema; every object it touches is schema-qualified.
create or replace function public.apply_card_review(
  p_card_id       uuid,
  p_user_id       uuid,
  p_due_at        timestamptz,
  p_interval_days double precision,
  p_ease          double precision,
  p_reps          integer,
  p_reviewed_at   timestamptz
)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.cards
     set srs_due_at        = p_due_at,
         srs_interval_days = p_interval_days,
         srs_ease          = p_ease,
         srs_reps          = p_reps,
         srs_reviewed_at   = p_reviewed_at,
         -- `updated_at` has a default but no trigger, so a rating would otherwise leave the
         -- row's modification time stale.
         updated_at        = now()
   where id = p_card_id
     -- Ownership scope (AC8): a caller can only ever rate its OWN card, and a card deleted
     -- meanwhile cannot be resurrected.
     and user_id = p_user_id
     -- Last-write-wins (DD-26), evaluated against the row as it stands, inside the same
     -- statement — so two devices racing cannot both "win" between a read and a write. A
     -- rating older than the stored one simply matches no row; matching zero rows is a
     -- LEGITIMATE outcome the caller treats as success, never as not_found.
     and (srs_reviewed_at is null or srs_reviewed_at < p_reviewed_at);
$$;

comment on function public.apply_card_review(uuid, uuid, timestamptz, double precision, double precision, integer, timestamptz) is
  'Records one spaced-repetition rating on the caller''s own card, but only if it is newer than the rating already stored (DD-26 last-write-wins). Affecting zero rows is success: the card may have been deleted, or the incoming rating may have lost the comparison. Called by the backend as service_role via PostgREST rpc.';

-- Only the backend (service role) may call this. anon/authenticated go through the HTTP API,
-- which resolves the user id from the verified JWT — they must not be able to pass an
-- arbitrary p_user_id straight to the database. (Row-level security on public.cards already
-- constrains them, since this function is SECURITY INVOKER; the revoke is defence in depth.)
revoke all on function public.apply_card_review(uuid, uuid, timestamptz, double precision, double precision, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_card_review(uuid, uuid, timestamptz, double precision, double precision, integer, timestamptz) to service_role;
