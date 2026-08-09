-- 011_translate_daily_budget — the day's translation characters are counted in the
-- database and reserved in one statement, before the vendor is called
-- (mvp/dd.md DD-36, mvp/srs.md NFR21, DW-99).
--
-- Why: `POST /translate` is unauthenticated by necessity (the extension works without an
-- account, FR17) and every cache miss costs real money at Google. Until this migration
-- there was NO bound on that spend of any kind on our side, and the obvious external
-- lever does not reach: Google's per-project quota cannot be set below 3,000,000
-- characters PER MINUTE, which is six times the entire monthly free allowance, every
-- minute; a Cloud Budget sends email and caps nothing. So the cap has to be ours.
--
-- And it cannot live in Node. The backend runs on Cloud Run, which scales horizontally
-- and to zero (docs/DELIVERY.md §5.4), so an in-process counter would reset on every
-- cold start and each instance would hand out a budget of its own — a guard that reports
-- success while the hole stays open, which is worse than no guard because it stops
-- anyone looking. The one place every instance shares is Postgres.
--
-- WHY ONE STATEMENT IS ENOUGH HERE, WHEN MIGRATION 010 NEEDED AN ADVISORY LOCK.
-- This is the trap 010's header warns about, and it does NOT apply here; the difference
-- is exactly one thing — WHAT THE PREDICATE READS. There, the predicate counted rows in
-- ANOTHER table (`cards`), and under READ COMMITTED a concurrent transaction's
-- uncommitted insert is invisible to it, so two callers at 99 both count 99 and only
-- serializing them could fix it. Here the predicate reads THE VERY ROW THE STATEMENT
-- LOCKS. Postgres locks the conflicting row BEFORE evaluating `ON CONFLICT DO UPDATE …
-- WHERE` (measured on the dev project during DD-28 and written into 010's own comments)
-- and re-evaluates that condition against the LATEST COMMITTED version of the row, so a
-- second caller blocks, wakes, sees the first caller's new total and is refused.
--
-- An advisory lock on top would therefore be a second lock guarding one row, and there
-- is no contention to relieve either: every caller in the world contends on ONE ROW PER
-- DAY by construction, so the row lock IS the serialization point. Its absence here is
-- deliberate and reasoned, not an oversight — do not "fix" it by adding one.
--
-- A REFUSAL IS A RETURNED ROW, never `raise exception`, for the same reason as 010: an
-- exception reaches the repository as an ordinary Postgres error, indistinguishable from
-- an outage. Here that distinction matters less than it does for cards (both ends map to
-- the same 503 the client already handles) but the shape is kept so the backend can log
-- "the budget refused this" separately from "the database is down".
--
-- WHAT THIS FUNCTION IS DELIBERATELY NOT ALLOWED TO KNOW: the number 20000. The budget
-- keeps its single home in `packages/backend/src/config/env.ts`
-- (DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET / TRANSLATE_DAILY_CHAR_BUDGET) and reaches SQL
-- only as `p_budget`. A `check` constraint or a trigger would have to know the number,
-- giving it a second definition site, and could only refuse by raising.
--
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project. See
-- migration 010's header and docs/DELIVERY.md §5.5 (DW-61).
--
-- STATUS, as of 2026-08-09:
--   * **APPLIED to the DEV project** (`tttbjczfzhanmgoyklhl`), deliberately OUTSIDE its
--     migration history, on migration 010's precedent and for the same reason: the body
--     was pushed with `execute_sql`, not `apply_migration`, so that dev actually has the
--     table and the function for the concurrency probe to fire at
--     (packages/backend/scripts/verify-translate-budget-atomicity.mts proves nothing
--     against a project where they do not exist) WITHOUT consuming this file's version
--     key. So dev has the objects but NO `20260809090000` row in
--     `supabase_migrations.schema_migrations`, and the next `supabase db push` at dev
--     still sees this migration as unseen and applies it — which is the point: the folder
--     stays the source of truth and the recorded history does not disagree with it. The
--     statements are `create table if not exists` / `create or replace`, so that push is
--     a clean no-op-or-overwrite and carries no state across. (Unlike 010, what is live on
--     dev right now is the body with the comments stripped only where SQL comments were
--     not part of the pasted text — the DDL itself is byte-identical to this file.)
--   * **NOT applied to the live (prod) project.** Applying it there is Lev's call at the
--     batch checkpoint and nothing here pre-empts it; see the DEPLOY ORDER note below,
--     which is the one thing that must be respected when it happens.
--
-- DEPLOY ORDER — THE MIGRATION GOES BEFORE THE BACKEND THAT CALLS IT. This is not a
-- preference. A backend deployed first calls a function that does not exist, gets
-- PGRST202, and — because the budget FAILS CLOSED by design — REFUSES EVERY TRANSLATION
-- until the function appears. (The user-visible effect is bounded and self-healing:
-- cards still save as `translation_status = 'pending'` and the retry pass fills them in
-- once the function exists. It is still a window nobody needs.) Applying this migration
-- EARLY is safe: it is purely additive — one new table and one new function, no existing
-- column, index or constraint touched — so the currently-deployed backend is unaffected,
-- and a rollback to a backend that does not call it leaves both harmlessly unused. The
-- deploy button already runs `supabase db push` before the image (DELIVERY.md §5.5), so
-- the ordinary path is correct by construction; a hand-rolled deploy is not.


-- ---------------------------------------------------------------------------------------
-- The counter: one row per UTC day
-- ---------------------------------------------------------------------------------------
-- `date` and not `timestamptz`, so "which day" has ONE representation and cannot be
-- re-interpreted by a timezone later. The primary key is what the reservation conflicts
-- on, and it is the only index this table needs — it is read and written by exactly one
-- statement, always by today's date.
--
-- Never pruned, deliberately: one small row per day is 365 rows a year, and it is also
-- the only record we will have of daily vendor spend — a fact this batch had to INFER
-- from cache rows, because nothing recorded it (DW-99's intake).
--
-- The reset needs no job and no cron: a new UTC day simply finds no row and takes the
-- insert branch below.
--
-- THE `check` IS NOT DECORATION. The counter is only ever moved by the function below,
-- which ADDS a reserved amount to it, so a negative total is not a state this system has
-- any way to want — and a stored negative would be worse than a merely wrong number: it
-- is BORROWED BUDGET, quietly funding part of tomorrow's spend as well as all of today's,
-- and it would clear itself only at the next midnight, having already paid for it. The
-- constraint sits here rather than only in the function's argument check for exactly the
-- reason the revoke/grant, the RLS and the pinned `search_path` are here: the guarantee
-- should rest on the database, not on the honesty of whatever calls it next.
create table if not exists public.translation_usage (
  usage_date      date        primary key,
  characters_used bigint      not null default 0 check (characters_used >= 0),
  updated_at      timestamptz not null default now()
);

-- RLS as a defence-in-depth backstop, mirroring `public.translations` and every other
-- table: no policy is defined, so anon and authenticated can read nothing here. The
-- backend reaches it as service_role, which bypasses RLS, and only through the function
-- below.
alter table public.translation_usage enable row level security;


-- ---------------------------------------------------------------------------------------
-- The reservation: POST /translate, between the cache miss and the vendor call
-- ---------------------------------------------------------------------------------------
-- SECURITY INVOKER (the default, stated explicitly on purpose, exactly as in 010): this
-- function must never be a way around row-level security. It carries no privileges of its
-- own — the backend calls it with the service role, and EXECUTE is granted to that role
-- only (see the grants below). `search_path = ''` pins name resolution so the body cannot
-- be redirected at a shadowing schema; every object it touches is schema-qualified.
-- (`pg_catalog` is searched implicitly and first even with an empty search_path, which is
-- what lets the unqualified `now()` resolve — 009 and 010 already rely on this.)
--
-- THE DAY BELONGS TO THE DATABASE. It is computed here, from `now()`, and there is no day
-- parameter for a caller to pass: one clock shared by every Cloud Run instance, so a
-- container with a skewed clock cannot write into yesterday.
create or replace function public.reserve_translation_budget(
  p_characters integer,
  p_budget     integer
)
returns table (granted boolean, usage_day date, used_characters bigint)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day   date;
  v_total bigint;
begin
  v_day := (now() at time zone 'utc')::date;

  -- BOTH ENDS OF THE RANGE, refused without writing.
  --
  -- The upper end: a single request larger than the WHOLE budget. Without this the INSERT
  -- branch would grant it — on a day with no row yet there is no conflict, so the
  -- `DO UPDATE … WHERE` never runs and nothing checks the ceiling. (The backend's own
  -- guards already keep one request to ≤ 1000 characters — the 16 KB body cap and the Zod
  -- length cap — so in practice this only bites when p_budget is set very low, including
  -- the deliberate kill-switch value 0.)
  --
  -- The lower end: `p_characters <= 0`. A NEGATIVE reservation would pass the ceiling test
  -- trivially and then SUBTRACT from the day's total — it does not merely fail to spend
  -- budget, it hands budget back, and on a full day it reopens the vendor and borrows into
  -- tomorrow's. A reservation of exactly ZERO is refused too: it buys nothing, and on an
  -- empty day it would create a row and answer `granted` even when p_budget is 0, which is
  -- the documented kill switch meaning "do not go to the vendor at all today" — the one
  -- answer that setting must never produce.
  --
  -- Neither is reachable through the shipped caller: only service_role may execute this,
  -- and the backend passes `text.length` for a string the shared Zod schema has already
  -- required to hold at least one non-whitespace character. That is precisely why this is
  -- a cheap two-word guard and not an architecture: it moves the defence off the honesty
  -- of the calling code and onto the database, where the rest of this file's defences
  -- already live. The `check` constraint on the table is the second half of the same move.
  if p_characters <= 0 or p_characters > p_budget then
    select u.characters_used into v_total
      from public.translation_usage u
     where u.usage_date = v_day;
    return query select false, v_day, coalesce(v_total, 0::bigint);
    return;
  end if;

  -- THE WHOLE DECISION, IN ONE STATEMENT. A returned row means granted, and the value
  -- returned is the day's total INCLUDING what was just reserved. ZERO ROWS RETURNED
  -- MEANS REFUSED — and, because the WHERE suppressed the update, nothing was written.
  --
  -- The predicate reads `u.characters_used`, i.e. the CONFLICTING (existing) row, which
  -- is the row this statement has already locked. See the header for why that is what
  -- makes a second lock unnecessary.
  insert into public.translation_usage as u (usage_date, characters_used, updated_at)
  values (v_day, p_characters, now())
  on conflict (usage_date) do update
     set characters_used = u.characters_used + p_characters,
         updated_at      = now()
   where u.characters_used + p_characters <= p_budget
  returning u.characters_used into v_total;

  if found then
    return query select true, v_day, v_total;
    return;
  end if;

  -- Refused. Read the day's current total for the caller's log line — it is 0 only if
  -- the row does not exist, which cannot happen on this path today (a missing row takes
  -- the insert branch and is granted) but is handled rather than assumed.
  select u.characters_used into v_total
    from public.translation_usage u
   where u.usage_date = v_day;
  return query select false, v_day, coalesce(v_total, 0::bigint);
end;
$$;

comment on function public.reserve_translation_budget(integer, integer) is
  'Reserves p_characters against the CURRENT UTC day''s translation budget of p_budget, deciding and writing in one statement so concurrent callers at the edge of the budget cannot both pass (DD-36). Returns one row: granted=true means the characters are already recorded (used_characters is the day''s new total); granted=false means refused and NOTHING was written (used_characters is the day''s unchanged total). p_characters must be strictly positive and no larger than p_budget — zero and negative amounts are refused rather than treated as a reservation, so no caller can hand budget back or reopen a spent day. The day is computed here from now() — there is no day argument. p_budget is passed in, never known here: its single home is the backend configuration. Called by the backend as service_role via PostgREST rpc.';

-- Only the backend (service role) may call this. anon/authenticated must not be able to
-- pass an arbitrary p_budget straight to the database — that would be the cap itself
-- handed to the caller it exists to bound. (RLS on public.translation_usage already
-- constrains them, since this function is SECURITY INVOKER; the revoke is defence in
-- depth, mirroring 009/010.)
revoke all on function public.reserve_translation_budget(integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_translation_budget(integer, integer) to service_role;
