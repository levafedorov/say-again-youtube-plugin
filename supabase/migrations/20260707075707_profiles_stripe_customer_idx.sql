-- 005_profiles_stripe_customer_idx (Story 4.1)
-- The Stripe webhook resolves a user on customer.subscription.* events via
--   UPDATE profiles ... WHERE stripe_customer_id = :customer
-- A UNIQUE PARTIAL index on stripe_customer_id (skipping the many NULL free-tier
-- rows) both:
--   1. removes the sequential scan on that lookup, and
--   2. guarantees at most ONE profile per Stripe customer, so the webhook's
--      match is safely 0-or-1 rows (prevents a duplicate-customer data bug).
-- NOTE: THIS DIRECTORY IS THE SOURCE OF TRUTH for the schema, not the live project.
-- Filenames carry the live history's own version keys, and `supabase db push` (run by
-- the deploy button) applies whatever a target project has not seen yet. Applying DDL
-- to a project WITHOUT committing the file here is what caused DW-61 — three migrations
-- went live and were never written down, and for weeks the repo could not rebuild the
-- database with nothing saying so. See docs/DELIVERY.md §5.5.
create unique index if not exists profiles_stripe_customer_id_key
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;
