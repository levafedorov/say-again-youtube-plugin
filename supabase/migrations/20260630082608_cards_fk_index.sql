-- 003b_cards_fk_index. Recovered 2026-07-23 from the dev project's migration
-- history (see 20260630082524_videos_cards.sql header for context).

-- Covering index for the (platform, video_id) FK on cards (flagged by advisor)
create index if not exists cards_platform_video_id_idx on cards (platform, video_id);
