-- 004_merge_profile_settings — the non-destructive first-sign-in settings merge (Story 3.5)
--
-- PROVENANCE: recovered VERBATIM (body below unchanged) from `docs/cicd-plan` @ e516f56
-- ("fix: complete the migration set - recover 003/003b/004 from dev history", 2026-07-23),
-- which had itself recovered it from the live project's own migration history after the
-- CI/CD prod-bootstrap audit found it had been applied but never committed. It is carried
-- here on 2026-07-27 because that branch is unmerged, so `main` alone could not rebuild
-- the database — the exact thing this directory exists to make possible (DW-61).
--
-- Live version: 20260701094750_merge_profile_settings. ALREADY APPLIED to the live project — do not re-run it there. It is
-- written to be re-runnable anyway (`create table if not exists` / `create index if not
-- exists` / `create or replace`), because a FRESH environment must be able to replay the
-- whole directory in order.
--
-- DUPLICATION WARNING: a parallel copy of this file lives at
-- `supabase/migrations/20260701094750_merge_profile_settings.sql` on `docs/cicd-plan`, under Supabase's timestamped naming.
-- That branch is missing 007/008/009, and this directory was missing 003/003b/004 — so the
-- complete set existed only across both. When `docs/cicd-plan` merges, ONE of the two
-- directories must win and the other must be deleted; do not leave both (DW-61).

-- 004_merge_profile_settings. Recovered 2026-07-23 from the dev project's
-- migration history (see 20260630082524_videos_cards.sql header for context).

-- Story 3.5: non-destructive first-sign-in settings merge (AC5/AC10).
-- Fill-only-null: an already-set cloud value wins; a null cloud value is filled
-- from the incoming local value. Done in one atomic UPDATE with COALESCE so
-- there is no read-modify-write race and no GET /profile (that is Story 3.7).
-- Only native_language / hover_to_pause are touched — subscription_status and
-- stripe_customer_id are webhook-owned and never touched here (DD §6).
-- The profiles row always exists (handle_new_user trigger, T-37), so this is
-- always an UPDATE. security invoker (default) + service-role key bypasses RLS;
-- search_path='' + fully-qualified public.profiles avoids the mutable-search_path
-- advisory. No table/column DDL — profiles columns already exist.
create or replace function public.merge_profile_settings(
  p_user_id uuid,
  p_native_language text,
  p_hover_to_pause boolean
)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.profiles
  set native_language = coalesce(native_language, p_native_language),
      hover_to_pause = coalesce(hover_to_pause, p_hover_to_pause),
      updated_at = now()
  where user_id = p_user_id;
$$;
