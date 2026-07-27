-- 003_videos_cards — the videos and cards tables (Story 3.4, DD §6)
--
-- PROVENANCE: recovered VERBATIM (body below unchanged) from `docs/cicd-plan` @ e516f56
-- ("fix: complete the migration set - recover 003/003b/004 from dev history", 2026-07-23),
-- which had itself recovered it from the live project's own migration history after the
-- CI/CD prod-bootstrap audit found it had been applied but never committed. It is carried
-- here on 2026-07-27 because that branch is unmerged, so `main` alone could not rebuild
-- the database — the exact thing this directory exists to make possible (DW-61).
--
-- Live version: 20260630082524_videos_cards. ALREADY APPLIED to the live project — do not re-run it there. It is
-- written to be re-runnable anyway (`create table if not exists` / `create index if not
-- exists` / `create or replace`), because a FRESH environment must be able to replay the
-- whole directory in order.
--
-- DUPLICATION WARNING: a parallel copy of this file lives at
-- `supabase/migrations/20260630082524_videos_cards.sql` on `docs/cicd-plan`, under Supabase's timestamped naming.
-- That branch is missing 007/008/009, and this directory was missing 003/003b/004 — so the
-- complete set existed only across both. When `docs/cicd-plan` merges, ONE of the two
-- directories must win and the other must be deleted; do not leave both (DW-61).

-- 003_videos_cards (Story 3.4). Recovered 2026-07-23 from the dev project's
-- migration history (supabase_migrations.schema_migrations): the file was
-- applied via mcp__supabase__apply_migration but never committed to the repo —
-- found during the CI/CD prod-bootstrap audit. Content verbatim; filename
-- carries the dev history version (20260630082524) for parity.

-- videos table: platform-neutral (T-13), PK is (platform, video_id)
create table if not exists videos (
  platform    text        not null,
  video_id    text        not null,
  url         text        not null,
  title       text        not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (platform, video_id)
);

-- cards table: per-user, denormalized view rebuilt via join on read (DD §6)
create table if not exists cards (
  id                  uuid        primary key,
  user_id             uuid        not null references auth.users(id),
  platform            text        not null,
  video_id            text        not null,
  phrase_text         text        not null,
  translation         text,
  translation_status  text        not null,
  translation_lang    text,
  timestamp_seconds   numeric     not null,
  created_at          timestamptz not null,
  updated_at          timestamptz not null default now(),
  foreign key (platform, video_id) references videos (platform, video_id),
  -- natural-key unique constraint (T-4: raw phrase_text, btree; phrase_hash swap in future)
  unique (user_id, platform, video_id, timestamp_seconds, phrase_text)
);

-- index on user_id for efficient per-user list queries (AC7/AC8)
create index if not exists cards_user_id_idx on cards (user_id);

-- RLS as defense-in-depth backstop (AC13, T-3): service-role key bypasses RLS,
-- so this does not change backend behavior — but mirrors profiles/translations.
alter table videos enable row level security;
alter table cards  enable row level security;
