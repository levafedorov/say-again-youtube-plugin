-- 20260720000000_cards_user_fk_on_delete_cascade (was 006) (test-reset convenience, 2026-07-20)
-- Make cards.user_id cascade when the owning auth.users row is deleted, so deleting a
-- user removes all of their cards automatically. profiles already cascades (see 002);
-- cards was created without it, so a user could not be cleanly deleted / left orphaned
-- card rows behind — awkward for test resets. videos and translations are shared,
-- non-user-scoped catalogs (no user_id) and are deliberately left untouched.
-- NOTE: the canonical migration history lives in Supabase (list_migrations →
-- cards_user_fk_on_delete_cascade, applied 2026-07-20); this dir is kept in parity for
-- review. Apply to the live project with mcp__supabase__apply_migration (production DDL,
-- requires explicit approval) or `supabase db push`.
-- Idempotent: only swaps the constraint when it is not already ON DELETE CASCADE
-- (confdeltype 'c'), so re-running is a no-op.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'cards_user_id_fkey'
      and conrelid = 'public.cards'::regclass
      and confdeltype = 'c'
  ) then
    alter table public.cards drop constraint cards_user_id_fkey;
    alter table public.cards
      add constraint cards_user_id_fkey
        foreign key (user_id) references auth.users(id) on delete cascade;
  end if;
end $$;
