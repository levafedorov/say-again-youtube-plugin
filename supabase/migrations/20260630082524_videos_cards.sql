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
