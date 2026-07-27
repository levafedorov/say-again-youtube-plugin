-- 003b_cards_fk_index — covering index for the cards→videos foreign key
--
-- PROVENANCE: recovered VERBATIM (body below unchanged) from `docs/cicd-plan` @ e516f56
-- ("fix: complete the migration set - recover 003/003b/004 from dev history", 2026-07-23),
-- which had itself recovered it from the live project's own migration history after the
-- CI/CD prod-bootstrap audit found it had been applied but never committed. It is carried
-- here on 2026-07-27 because that branch is unmerged, so `main` alone could not rebuild
-- the database — the exact thing this directory exists to make possible (DW-61).
--
-- Live version: 20260630082608_cards_fk_index. ALREADY APPLIED to the live project — do not re-run it there. It is
-- written to be re-runnable anyway (`create table if not exists` / `create index if not
-- exists` / `create or replace`), because a FRESH environment must be able to replay the
-- whole directory in order.
--
-- DUPLICATION WARNING: a parallel copy of this file lives at
-- `supabase/migrations/20260630082608_cards_fk_index.sql` on `docs/cicd-plan`, under Supabase's timestamped naming.
-- That branch is missing 007/008/009, and this directory was missing 003/003b/004 — so the
-- complete set existed only across both. When `docs/cicd-plan` merges, ONE of the two
-- directories must win and the other must be deleted; do not leave both (DW-61).

-- 003b_cards_fk_index. Recovered 2026-07-23 from the dev project's migration
-- history (see 20260630082524_videos_cards.sql header for context).

-- Covering index for the (platform, video_id) FK on cards (flagged by advisor)
create index if not exists cards_platform_video_id_idx on cards (platform, video_id);
