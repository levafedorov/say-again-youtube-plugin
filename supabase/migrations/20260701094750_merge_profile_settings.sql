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
