-- 005_profiles_stripe_customer_idx (Story 4.1)
-- The Stripe webhook resolves a user on customer.subscription.* events via
--   UPDATE profiles ... WHERE stripe_customer_id = :customer
-- A UNIQUE PARTIAL index on stripe_customer_id (skipping the many NULL free-tier
-- rows) both:
--   1. removes the sequential scan on that lookup, and
--   2. guarantees at most ONE profile per Stripe customer, so the webhook's
--      match is safely 0-or-1 rows (prevents a duplicate-customer data bug).
-- NOTE: the canonical migration history lives in Supabase (list_migrations →
-- ...004_merge_profile_settings); this dir is kept in parity for review. Apply to
-- the live project with mcp__supabase__apply_migration (requires explicit
-- approval — a production DDL) or `supabase db push`.
create unique index if not exists profiles_stripe_customer_id_key
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;
