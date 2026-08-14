-- 012_stripe_event_ordering — the subscription status write becomes conditional on OUR
-- clock, and every Stripe event id is journalled once it has been processed
-- (mvp/dd.md DD-42, DW-44).
--
-- Why: `handleSubscriptionEvent` wrote the mapped status unconditionally, and Stripe does
-- not guarantee delivery order (and retries a failed delivery for up to three days — a
-- path our own 503-on-store-failure branch exists to ASK for). So a cancellation that
-- overtook an older `active` was overwritten by the stale `active`, and the person who
-- cancelled kept an unlimited deck with nobody billing them; the mirror case is worse — a
-- stale `canceled` landing after a genuine `active` shows the 100-card cap and an invitation
-- to upgrade to somebody who is paying.
--
-- The fix in the backend is that the payload is no longer trusted at all: on every event
-- that would change `subscription_status` the subscription is RE-READ from Stripe and the
-- status written is the one mapped from that read, so arrival order stops mattering. This
-- migration is the database half of it, and it is two supports plus one function:
--
--   1. `profiles.subscription_synced_at` — the moment WE read the subscription from Stripe,
--      on our own clock, NEVER `event.created`. (`event.created` is second-resolution and a
--      cancel flow genuinely emits `customer.subscription.updated` and `.deleted` inside the
--      same second: a strict `<` would silently drop the second event and a `<=` would
--      restore last-writer-wins. There is no correct answer to that tie, which is why
--      nothing in this design reads that field — see DD-42.)
--   2. `stripe_processed_events` — the `event.id` journal. Checked BEFORE processing and
--      written AFTER it succeeds. Writing it first would be atomic and wrong: a transient
--      store failure after the row exists returns 503, Stripe redelivers, the redelivery
--      sees "already processed" and skips, and the write is lost for good — which is the
--      exact failure this whole item exists to prevent.
--   3. `public.apply_subscription_status(...)` — the conditional write, in the same shape as
--      `apply_card_review` (`20260727075115_cards_apply_review_fn.sql`): the comparison lives
--      inside one statement, evaluated against the row as it stands, so two handlers that
--      read Stripe at t1 < t2 cannot land their writes in the order t2, t1. Re-reading alone
--      does NOT close that window; this does.
--
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project.
-- Filenames carry the live history's own version keys, and `supabase db push` (run by the
-- deploy button) applies whatever a target project has not seen yet. Applying DDL to a
-- project WITHOUT committing the file here is what caused DW-61 — three migrations went live
-- and were never written down, and for weeks the repo could not rebuild the database with
-- nothing saying so. See docs/DELIVERY.md §5.5.
--
-- STATUS, as of 2026-08-14: **NOT applied to any project.** Applying it is Lev's call at the
-- batch checkpoint and nothing here pre-empts it. The DEPLOY ORDER note below is the one
-- thing that must be respected when it happens.
--
-- DEPLOY ORDER — THIS MIGRATION GOES BEFORE THE BACKEND THAT CALLS IT. A backend deployed
-- first calls a function that does not exist, gets PGRST202, and — because a store failure on
-- this path is classified transient — answers 503, so Stripe redelivers until the function
-- appears (self-healing, but no subscription status lands in the meantime, which for a fresh
-- purchase means the person paid and is still on the free cap until the window closes).
-- Applying this migration EARLY is safe and is the right order: it is purely additive — one
-- NULLABLE column, one new table, one new function; no existing column, index or constraint
-- is touched — so the currently-deployed backend is unaffected by it, and a rollback to a
-- backend that does not call the function leaves all three harmlessly unused. The deploy
-- button already runs `supabase db push` before the image (DELIVERY.md §5.5), so the ordinary
-- path is correct by construction; a hand-rolled deploy is not.
--
-- SAFE ON A POPULATED DATABASE (C5): existing rows get `subscription_synced_at = null`, which
-- the guard below reads as "never synced", so the FIRST event for any existing account wins
-- unconditionally and nobody's status is frozen by the upgrade.


-- ---------------------------------------------------------------------------------------
-- 1. The monotonic stamp on profiles
-- ---------------------------------------------------------------------------------------
-- Nullable with NO default, deliberately: a default of now() would stamp every existing row
-- with the moment of the migration, and every event already in flight at that moment — a
-- Stripe redelivery of something that happened minutes ago is entirely normal — would then
-- lose the comparison against a value that records nothing but when we ran a DDL statement.
-- `null` is the honest reading of "we have never read this subscription from Stripe".
--
-- Server-internal (AC10, NFR13): `getProfile` names its columns and does not name this one,
-- `PATCH /profile` never writes it, and `GetProfileResponse` never carries it. No client
-- route can read or write it.
alter table public.profiles
  add column if not exists subscription_synced_at timestamptz;

comment on column public.profiles.subscription_synced_at is
  'The moment WE read this subscription''s state from Stripe, on our own clock — never event.created (DD-42). The status write is conditional on this being strictly older than the incoming stamp, so a concurrent handler that read earlier cannot land later. Null means never synced, so the first event for an account always wins. Server-internal: never selected by GET /profile, never client-writable.';


-- ---------------------------------------------------------------------------------------
-- 2. The event journal
-- ---------------------------------------------------------------------------------------
-- THE PRIMARY KEY IS THE GUARD. The backend inserts with ON CONFLICT DO NOTHING, so two
-- concurrent copies of one event cannot both record it and the loser of the race is not an
-- error. No `user_id`, no foreign key, no relationship to anything: this table is a record of
-- what the webhook has finished, not of what an account is.
--
-- Unpruned by design. Stripe retries for at most three days, so nothing older than that is
-- load-bearing, and at this product's volume the table grows by a handful of rows a day.
-- Pruning is recorded as debt rather than built with no scheduler to run it (DD-42).
create table if not exists public.stripe_processed_events (
  event_id     text        primary key,
  event_type   text        not null,
  processed_at timestamptz not null default now()
);

comment on table public.stripe_processed_events is
  'One row per Stripe event id the webhook has FINISHED processing (DD-42). Checked before processing and written after it succeeds — never before, because a row written first would let a 503-and-redeliver skip the redelivery and lose the write for good. event_type is forensic only and is never read by logic.';

-- RLS as a defence-in-depth backstop, mirroring every other table here: no policy is
-- defined, so anon and authenticated can read nothing. The backend reaches it as
-- service_role, which bypasses RLS. This is the second half of C6 — no client route can read
-- or write this state, and the database says so as well as the code.
alter table public.stripe_processed_events enable row level security;


-- ---------------------------------------------------------------------------------------
-- 3. The conditional write
-- ---------------------------------------------------------------------------------------
-- SECURITY INVOKER (the default, stated explicitly on purpose, exactly as in 009/010/011):
-- this function must never be a way around row-level security. It carries no privileges of
-- its own — the backend calls it with the service role, and EXECUTE is granted to that role
-- only (see the grants below). `search_path = ''` pins name resolution so the body cannot be
-- redirected at a shadowing schema; every object it touches is schema-qualified.
-- (`pg_catalog` is searched implicitly and first even with an empty search_path, which is
-- what lets the unqualified `now()` resolve — 009/010/011 already rely on this.)
--
-- ONE FUNCTION, TWO WAYS IN, because the webhook has two ways of knowing who the row belongs
-- to and they must not drift apart:
--
--   * p_user_id NOT NULL  — the CHECKOUT arm. The user came from the session's
--     `client_reference_id`; `p_stripe_customer_id` is the value to WRITE (this is the one
--     path that ever sets it — it is the linkage every later event resolves through).
--   * p_user_id NULL      — the SUBSCRIPTION arm. The user is resolved BY the stored
--     `stripe_customer_id`, and that column is left exactly as it stands.
--
-- WHAT `matched` MEANS, precisely, because the service branches on it: a profiles row EXISTS
-- for the key it was given. It does NOT mean the update happened. Those are different facts
-- and conflating them would be a bug with a user behind it — a stale event that correctly
-- loses the timestamp comparison would otherwise be reported as "no profile carries this
-- customer id", i.e. as data drift, and logged as something for a human to go and reconcile
-- when in fact the system did exactly the right thing.
create or replace function public.apply_subscription_status(
  p_user_id            uuid,
  p_stripe_customer_id text,
  p_status             text,
  p_synced_at          timestamptz
)
returns table (matched boolean, previous_customer_id text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_previous text;
begin
  -- Resolve the row and LOCK it. `for update` is what makes the value reported back as
  -- previous_customer_id, and the comparison made below, both true of the row as it stands
  -- rather than of a snapshot a concurrent handler has already moved on from: a second
  -- caller blocks here, wakes with the first caller's committed values and decides against
  -- those. One row, always reached by its own key, so there is nothing to deadlock against.
  if p_user_id is not null then
    select p.user_id, p.stripe_customer_id
      into v_user_id, v_previous
      from public.profiles p
     where p.user_id = p_user_id
       for update;
  elsif p_stripe_customer_id is not null then
    -- 0-or-1 by construction: the unique partial index on stripe_customer_id (migration 005)
    -- guarantees at most one profile per Stripe customer.
    select p.user_id, p.stripe_customer_id
      into v_user_id, v_previous
      from public.profiles p
     where p.stripe_customer_id = p_stripe_customer_id
       for update;
  else
    -- Neither key. Not reachable through the shipped caller (the service refuses to call
    -- without one), and answered rather than assumed.
    return query select false, null::text;
    return;
  end if;

  if v_user_id is null then
    -- No profile carries this key. Genuine data drift the service logs and acknowledges with
    -- 200 — a redelivery cannot fix it (AC12).
    return query select false, null::text;
    return;
  end if;

  -- THE GUARD, evaluated inside the same statement as the write. A STRICT `<`: an incoming
  -- stamp equal to the stored one is dropped, and dropping it changes nothing, because two
  -- reads at the same instant observed the same Stripe state and would write the same value.
  -- This is the exact answer `event.created` could not give, and it is available only because
  -- we own this clock (DD-42).
  --
  -- Matching zero rows here is a LEGITIMATE outcome — a handler that read Stripe earlier
  -- than the stored stamp has nothing to say — and the caller treats it as success, never as
  -- not_found.
  update public.profiles p
     set subscription_status = p_status,
         -- The checkout arm writes the linkage; the subscription arm must never touch it
         -- (AC10 — that column is set on first checkout and by nothing else).
         stripe_customer_id = case
           when p_user_id is not null then p_stripe_customer_id
           else p.stripe_customer_id
         end,
         subscription_synced_at = p_synced_at,
         -- `updated_at` has a default but no trigger, so a status change would otherwise
         -- leave the row's modification time stale (same reasoning as 009).
         updated_at = now()
   where p.user_id = v_user_id
     and (p.subscription_synced_at is null or p.subscription_synced_at < p_synced_at);

  return query select true, v_previous;
end;
$$;

comment on function public.apply_subscription_status(uuid, text, text, timestamptz) is
  'Writes one subscription status onto a profile, but only if p_synced_at is strictly newer than the stamp already stored (DD-42). p_user_id set = the checkout arm (resolve by user, WRITE p_stripe_customer_id); p_user_id null = the subscription arm (resolve BY p_stripe_customer_id, leave that column alone). Returns matched = "a profiles row exists for that key", which is NOT the same as "the update happened": a stale event that loses the timestamp comparison returns matched=true and writes nothing, and that is success, not drift. previous_customer_id is the customer id the row carried BEFORE the call, so the caller can flag a repeat checkout that replaced a still-billing Stripe customer. Called by the backend as service_role via PostgREST rpc.';

-- Only the backend (service role) may call this. anon/authenticated go through the HTTP API,
-- which never exposes subscription writes at all — subscription_status is webhook-owned and
-- not client-writable (AC10, NFR13), so handing them a function that sets it by user id would
-- be handing them the thing the whole boundary exists to keep out. (RLS on public.profiles
-- already constrains them, since this function is SECURITY INVOKER; the revoke is defence in
-- depth, mirroring 009/010/011.)
revoke all on function public.apply_subscription_status(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_subscription_status(uuid, text, text, timestamptz) to service_role;
