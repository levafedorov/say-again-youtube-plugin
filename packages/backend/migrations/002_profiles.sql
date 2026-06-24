-- Story 3.1: profiles table + auto-provision trigger (AC 6, DD §6).
-- Applied via apply_migration (tracked migration history, Epic 2 retro forward-note).
-- RLS enabled as defense-in-depth; backend uses service-role key which bypasses it.

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  native_language text,
  hover_to_pause boolean,
  subscription_status text not null default 'free',
  stripe_customer_id text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table public.profiles enable row level security;

-- Auto-provision trigger: inserts a profiles row for every new auth.users entry.
-- Fires for both email/password (Story 3.1) and Google OAuth (Story 3.2) with no
-- extra handler code needed — the trigger is the canonical Supabase pattern.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (user_id)
  values (new.id)
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
