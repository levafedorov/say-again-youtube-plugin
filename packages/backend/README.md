# @say-again/backend

**Updated:** 2026-08-01

Hono service — the single boundary between the extension and the outside world
(Supabase auth + Postgres, Google Cloud Translation, Stripe). The extension never calls
those services directly.

## Run

```bash
pnpm --filter @say-again/backend dev         # tsx watch on :3000, reads .env
pnpm --filter @say-again/backend relay:only  # ONLY the review-player relay, on :4700
```

`relay:only` (`scripts/serve-review-relay.mts`) serves the two static relay files and
nothing else. It exists for manual review-player testing: a page on
`https://www.youtube.com` cannot frame a loopback address, so the relay has to come from a
real internet address — usually a `cloudflared` tunnel in front of :4700. Tunnelling the
whole API on :3000 would expose every endpoint to anyone holding the address; this script
exposes two files that read no user data. The header comment in the script has the full
recipe.

Env vars live in `.env` (gitignored — see `.env.example` for the full list; validated
fail-fast at boot in `src/config/env.ts`). Design details, endpoint list and error-code
conventions: `docs/mvp/dd.md` §5.

## Layout

- `src/index.ts` — bootstrap only (validate env → build providers → `createApp` → serve)
- `src/app.ts` — app assembly / route wiring
- `src/http/routes/` — `health` (dependency-free liveness, mounted first; it is what the
  deploy workflow smoke-tests), `review-player` (the static, unauthenticated relay page
  at `/review-player.html` that the review card's embedded player loads — DD-27; it is
  mounted at the root, so its URL is stable), `auth`, `cards`, `profile`, `translate`,
  `billing`, `webhooks-stripe`
- `src/http/middleware/` — `require-auth.ts` (the bearer-token gate `app.ts` injects into
  `auth`, `cards`, `profile` and `billing`) and `rate-limit.ts` (the per-IP limiter for
  the public routes — `translate`, `auth`, the Stripe webhook; omitted in unit tests, so
  those run unthrottled)
- `src/http/error-handler.ts` — the single `onError` seam that maps a domain error to the
  standard `{ error: { code, message } }` body
- `src/providers/` — SDK boundaries (Supabase, Google Translate, Stripe)
- `src/services/` — domain logic between routes and providers

## Tests

```bash
pnpm --filter @say-again/backend test   # Vitest, colocated *.test.ts
```

`webhooks-stripe.integration.test.ts` runs in the same suite. Build `@say-again/shared`
first if typecheck complains about missing `dist/`.

That suite is **hermetic and offline** — nothing in it touches a network or a database,
and it must stay that way.

### The card-limit atomicity probe (not part of `test`)

```bash
pnpm --filter @say-again/backend exec tsx --env-file=.env \
  scripts/verify-card-limit-atomicity.mts
```

**When it is mandatory** (DEV_RULES §10 — a manual gate has to be declared, not assumed):

- **Before any deploy** whose diff touches `src/providers/cards-repository.ts`,
  `src/services/cards-service.ts`, or `supabase/migrations/*within_limit*`. Those three are
  the whole enforcement path; a change to any of them can re-open the race while every
  automated gate stays green.
- **Once on a batch branch, before its checkpoint** (§13.2), together with the live-YouTube
  suite — same reason it sits beside them: it needs a real database and cannot run in CI.

It is **not** required for an unrelated backend change, and it is not run per track.

The script itself is compiled by `pnpm --filter @say-again/backend typecheck`, which runs
against `tsconfig.check.json` (`src` **+** `scripts`) rather than the build config. That is
deliberate: this probe is the only evidence the cap is atomic, it imports the repository by
name, and before that config existed a rename in `src` could kill it with CI still green.
Running it is manual; keeping it *compiling* is automatic.

Some things cannot be proved with a mock. The free-tier card cap (DW-50, DD-28, B3) is
one of them: the claim is that two saves arriving *at the same instant* cannot both pass
the same check, and a mocked repository can only ever show that the service called a
member — the old, racy code passed every mock-level test it had. So this script fires ten
genuinely parallel calls, from ten independent Supabase clients, at the real **dev**
project, and counts rows. It also carries the one assertion the service-level suite could
not keep once the decision moved into SQL: that a refusal writes **nothing** — not the
card and not the `videos` row.

It needs `SUPABASE_URL` / `SUPABASE_SECRET_KEY` from `packages/backend/.env` and the
`*_cards_within_limit_fns.sql` migration applied to that project. It refuses to run
against production. It creates its own throwaway auth user, its own `zz-<run>-…` video
rows and nothing else, and deletes all of them in a `finally`. It is deliberately named
`.mts` rather than `*.test.ts` so `pnpm test` never picks it up.

Its first scenario is a **negative control**: the old count-then-insert shape, run at the
same parallelism, must visibly break the cap. If that control ever stops failing, the race
is not reproducing on that machine and every pass after it is unproven, not proved.
