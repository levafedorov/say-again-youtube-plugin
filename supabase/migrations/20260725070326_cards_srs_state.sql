-- 007_cards_srs_state — spaced-repetition state on the card (mvp/dd.md DD-24, Epic 12).
--
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project.
-- Filenames carry the live history's own version keys, and `supabase db push` (run by
-- the deploy button) applies whatever a target project has not seen yet. Applying DDL
-- to a project WITHOUT committing the file here is what caused DW-61 — three migrations
-- went live and were never written down, and for weeks the repo could not rebuild the
-- database with nothing saying so. See docs/DELIVERY.md §5.5.
--
-- Additive only: no column is dropped or renamed, and no SRS column joins the unique
-- natural key, so dedup / idempotent re-save / the bulk overflow policy are unaffected.

alter table public.cards
  add column if not exists srs_due_at        timestamptz,
  add column if not exists srs_interval_days double precision not null default 0,
  add column if not exists srs_ease          double precision not null default 2.5,
  add column if not exists srs_reps          integer          not null default 0,
  add column if not exists srs_reviewed_at   timestamptz;

-- Every pre-existing card enters the queue immediately, in the order it was saved
-- (DD-24) — not all at one instant, which would make a large collection due together.
update public.cards set srs_due_at = created_at where srs_due_at is null;

alter table public.cards alter column srs_due_at set not null;
alter table public.cards alter column srs_due_at set default now();

-- Supports a future server-side due query. The MVP computes the queue client-side so
-- it stays correct offline (SRS §4.17), but the index costs nothing to add now.
create index if not exists cards_user_due_idx on public.cards (user_id, srs_due_at);
