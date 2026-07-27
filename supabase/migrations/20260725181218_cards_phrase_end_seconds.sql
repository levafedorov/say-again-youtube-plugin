-- 008_cards_phrase_end_seconds — the phrase's spoken end travels with the card (Epic 12
-- follow-up, T-66).
--
-- Why: review replays a card inside an embedded player that has no transcript of its own,
-- so the phrase's extent is only knowable at CAPTURE time. Without this column the review
-- card can only fall back to a fixed span, which plays the whole caption line the phrase
-- sat in — reported by Lev in live review, 2026-07-25.
--
-- NOTE (same caveat as 005/006/007): the canonical migration history lives in Supabase
-- (`list_migrations`); this directory is kept in parity for review. Apply to the live
-- project with `mcp__supabase__apply_migration` (a production DDL — requires explicit
-- approval) or `supabase db push`.
--
-- Additive and nullable: existing cards keep NULL and fall back to the shared span, and the
-- column is not part of the unique natural key, so dedup and idempotent re-save are
-- unaffected.

alter table public.cards
  add column if not exists phrase_end_seconds double precision;

comment on column public.cards.phrase_end_seconds is
  'Spoken end of the phrase (seconds), captured from per-word timing at save time. Null on cards saved before this column and on line-level captions. Review plays the saved phrase, not the caption line around it.';
