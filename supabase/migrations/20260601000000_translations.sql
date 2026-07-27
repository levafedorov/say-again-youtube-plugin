-- Story 2.1 — translations cache (DD §6).
-- The ONLY table this story needs. `videos`/`cards`/`profiles` belong to Story 3.4.
-- Immutable per (target_lang, text_hash): POST /translate reads this before
-- calling the vendor and writes back on a miss; a hit never needs revalidation.
-- Shared across users — intentionally outside the user graph, no foreign keys.

create table if not exists public.translations (
  target_lang text        not null,                 -- Google v2 target code (ISO-639-1)
  text_hash   text        not null,                 -- sha256(exact request text) — fixed-size key
  source_text text        not null,                 -- original text, for reference
  translation text        not null,                 -- cached result
  created_at  timestamptz not null default now(),
  primary key (target_lang, text_hash)
);

-- RLS as defense-in-depth backstop, mirroring every other table. In the dev
-- project this was enabled implicitly by the platform's ensure_rls event
-- trigger (rls_auto_enable) rather than by this file — made explicit here
-- (2026-07-23) so prod bootstrap does not depend on platform behavior.
alter table public.translations enable row level security;
