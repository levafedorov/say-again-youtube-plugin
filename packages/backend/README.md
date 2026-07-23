# @say-again/backend

Hono service — the single boundary between the extension and the outside world
(Supabase auth + Postgres, Google Cloud Translation, Stripe). The extension never calls
those services directly.

## Run

```bash
pnpm --filter @say-again/backend dev    # tsx watch on :3000, reads .env
```

Env vars live in `.env` (gitignored — see `.env.example` for the full list; validated
fail-fast at boot in `src/config/env.ts`). Design details, endpoint list and error-code
conventions: `docs/mvp/dd.md` §5.

## Layout

- `src/index.ts` — bootstrap only (validate env → build providers → `createApp` → serve)
- `src/app.ts` — app assembly / route wiring
- `src/http/routes/` — `auth`, `cards`, `profile`, `translate`, `billing`,
  `webhooks-stripe`
- `src/providers/` — SDK boundaries (Supabase, Google Translate, Stripe)
- `src/services/` — domain logic between routes and providers

## Tests

```bash
pnpm --filter @say-again/backend test   # Vitest, colocated *.test.ts
```

`webhooks-stripe.integration.test.ts` runs in the same suite. Build `@say-again/shared`
first if typecheck complains about missing `dist/`.
