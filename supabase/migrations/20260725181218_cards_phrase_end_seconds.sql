-- 008_cards_phrase_end_seconds — the phrase's spoken end travels with the card (Epic 12
-- follow-up, T-66).
--
-- Why: review replays a card inside an embedded player that has no transcript of its own,
-- so the phrase's extent is only knowable at CAPTURE time. Without this column the review
-- card can only fall back to a fixed span, which plays the whole caption line the phrase
-- sat in — reported by Lev in live review, 2026-07-25.
--
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project.
-- Filenames carry the live history's own version keys, and `supabase db push` (run by
-- the deploy button) applies whatever a target project has not seen yet. Applying DDL
-- to a project WITHOUT committing the file here is what caused DW-61 — three migrations
-- went live and were never written down, and for weeks the repo could not rebuild the
-- database with nothing saying so. See docs/DELIVERY.md §5.5.
--
-- Additive and nullable: existing cards keep NULL and fall back to the shared span, and the
-- column is not part of the unique natural key, so dedup and idempotent re-save are
-- unaffected.

alter table public.cards
  add column if not exists phrase_end_seconds double precision;

comment on column public.cards.phrase_end_seconds is
  'Spoken end of the phrase (seconds), captured from per-word timing at save time. Null on cards saved before this column and on line-level captions. Review plays the saved phrase, not the caption line around it.';
