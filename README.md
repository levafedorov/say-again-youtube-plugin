# SayAgain

**Updated:** 2026-07-31

Browser extension for language learners. On a YouTube video, select a phrase from
the subtitles → replay or loop it → save it as a card. Cards are stored locally and,
once you sign in, synced to the cloud so they follow you across devices. Each card
can carry a translation into your native language.

- **Capture** — a rolling subtitle strip renders under YouTube's own controls; drag to
  select a phrase (or a whole line) and a capture card appears.
- **Replay / loop** — play the phrase again, or loop it, without losing your place.
- **Save & translate** — saved cards live in a slide-in panel opened from a control-bar
  **Cards** button; each card shows its translation (fetched in the background).
- **Accounts & sync** — sign in with email or Google; local cards merge to the cloud on
  first sign-in and stay in sync afterwards.
- **Review** — saved cards come back on a spaced-repetition schedule (SM-2): a session
  launched from the cards panel plays each card's own saved moment inline, asks you to
  recall it, and reschedules it from your answer — so one session can mix cards from
  different videos with no navigation.
- **Free vs Pro** — the free tier is capped at 100 cards; a Pro subscription (via Stripe)
  is unlimited. Subscription management is delegated to the Stripe Customer Portal.

## Architecture

pnpm monorepo with three packages:

| Package | What it is |
|---|---|
| `packages/extension` | The WXT (Manifest V3) extension — Vue 3 + Pinia, CSS Modules inside shadow roots. The background service worker owns auth tokens and all network calls. |
| `packages/backend` | A Hono service — the single boundary in front of Supabase (auth + Postgres), Google Cloud Translation, and Stripe. The extension never calls those directly. |
| `packages/shared` | Cross-package contracts (Zod schemas + types) consumed by both, built to `dist/`. |

Design docs live in `docs/` (`docs/mvp/dd.md`, `docs/mvp/considerations.md` for the
accepted trade-offs). The e2e harness is documented in `packages/extension/e2e/README.md`.

## Run locally

### Everything at once (manual testing)

```bash
pnpm manual        # relay :4700 → cloudflared tunnel → extension build → backend :3000
```

One command brings up the whole manual-test stand and prints the folder to load in
`chrome://extensions`. The order matters and is not rearrangeable: the tunnel's https
address is **baked into the extension bundle** (`WXT_REVIEW_RELAY_URL`), so the build
can only run once cloudflared has announced it. The address is new on every run —
re-load (↻) an already-installed extension or the review player shows a black frame.

Why a tunnel at all: a page on `https://www.youtube.com` cannot iframe a loopback
address (Chrome blocks internet → localhost silently), so the review player needs a
real internet origin. Only the two static relay files are exposed — the API stays on
plain `localhost:3000`, since it is called by the extension's background worker, not by
the YouTube page. Requires `cloudflared` on PATH.

Flags: `--no-tunnel` (offline; review player stays black, everything else works),
`--no-build`, `--no-backend`, `--relay-port` / `--backend-port`.

### Prerequisites

- Node.js 24 and `pnpm` 10 (what CI runs; anything recent works for local dev)
- A Chromium-based browser (Chrome / Edge / Brave). Firefox is a supported target via
  WXT but the primary manual flow is Chromium.
- Backend secrets (Supabase / Google / Stripe) in `packages/backend/.env`, and the
  extension build vars (`WXT_BACKEND_URL`, `WXT_STRIPE_PAYMENT_LINK`, plus the **optional**
  `WXT_REVIEW_RELAY_URL`) — see `packages/extension/.env.example`. Without a backend the
  capture/replay UI still works; translation, auth, sync, and billing need it.

### Build the extension

```bash
pnpm install
pnpm --filter @say-again/shared build      # shared/ is consumed as compiled dist
pnpm --filter @say-again/extension build   # → .output/chrome-mv3
```

Then load it: open `chrome://extensions`, enable **Developer mode**, click **Load
unpacked**, and select `.output/chrome-mv3`.

### Run the backend (for translation / auth / sync / billing)

```bash
pnpm --filter @say-again/backend dev       # tsx watch on :3000
```

### Hot reload (extension dev server)

```bash
pnpm --filter @say-again/extension dev      # WXT dev server (HMR) on :3001
```

## Persistence

Cards persist to `chrome.storage.local` and survive tab reloads and cross-video
navigation. When signed in, they sync to the cloud (upload on save, cloud-authoritative
hydrate); signing out clears the local card cache for privacy on shared browsers.

## Tests

```bash
pnpm --filter @say-again/backend test               # backend unit tests (Vitest)
pnpm --filter @say-again/extension test             # extension unit tests (Vitest)
pnpm --filter @say-again/extension e2e:build        # build + run the Playwright e2e suite
pnpm --filter @say-again/extension e2e:live         # the same extension against real youtube.com
```

The e2e suite drives the **built** extension in a real Chromium against local YouTube
snapshots and a fake backend — fully isolated from a running dev backend (fake backend on
`:3100`, its build in `.output/chrome-mv3-e2e`). See `packages/extension/e2e/README.md`
and `packages/extension/e2e/COVERAGE.md`.

`e2e:live` is the opposite half — the **production** build (`pnpm --filter
@say-again/extension build` first, not the `--mode e2e` one) against the real youtube.com, by
hand and never in CI. Read `packages/extension/e2e/live/README.md` before running it.

## Release build

The normal path is **not** either of these commands: it is the **"Release extension"
workflow** in the Actions tab, which runs both on a clean checkout and stages the package in
the store item's draft. The button press is the gate.

```bash
pnpm release:extension                              # build the zip
pnpm release:upload                                 # stage that zip in the store item's DRAFT
pnpm release:upload --dry-run                       # check the credentials are SET, locate the archive
```

**Neither the workflow nor these commands submits for review.** They stage the package and
stop; `Submit for Review` is pressed by hand, because a store item has one draft holding the
package *and* the listing copy, and submitting posts all of it as a unit
(`docs/DELIVERY.md` §6.6).

`release:extension` is the only sanctioned way to build for the store. It holds the production
backend URL and Stripe payment link as constants, refuses to build if either is missing, and
re-reads the finished bundle to prove the origin reached `host_permissions` and the payment
link reached the JS — a hand-built bundle silently loses them and every Upgrade button answers
"temporarily unavailable". See `docs/DELIVERY.md` §6.2.

`release:upload` takes the newest **`*-chrome.zip`** in `packages/extension/.output/`. The name
matters: wxt can write a second archive into the same folder — `*-sources.zip`, which Mozilla
requires for review — and it writes it *last*, so "newest file" alone would pick the project's
source code and send it to the store. It then reads `manifest.json` out of the archive it chose
before sending anything, because a debug archive carries the same file name as a release one
and the only way to tell those apart is to look inside. It needs `CWS_CLIENT_ID`,
`CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` and `CWS_ITEM_ID` in the environment (repository
secrets in CI).

`--dry-run` checks those four are **set** and locates the archive, without contacting the
store. It cannot tell you a credential still *works* — a revoked refresh token only surfaces on
a real run. That is deliberate: its job is to fail in seconds, before the build, rather than
after it.
