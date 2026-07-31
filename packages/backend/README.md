# @say-again/backend

**Updated:** 2026-07-31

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
