# @say-again/extension

**Updated:** 2026-08-11

The WXT (Manifest V3) browser extension — Vue 3 + Pinia + reka-ui, shadow-root mounted
UI on YouTube watch pages. The background service worker owns auth tokens and all
network calls; content scripts talk to it via messaging.

## Build & run

```bash
pnpm --filter @say-again/shared build       # prerequisite: shared is consumed as dist/
pnpm --filter @say-again/extension dev      # WXT dev server (HMR)
pnpm --filter @say-again/extension build    # production build → .output/chrome-mv3
```

Load unpacked from `.output/chrome-mv3` (`chrome://extensions` → Developer mode).
Build vars: `.env` / `.env.example`.

| Var | Required? | What it is |
|---|---|---|
| `WXT_BACKEND_URL` | yes (defaults to `http://localhost:3000`) | Base URL of the backend the extension calls. |
| `WXT_STRIPE_PAYMENT_LINK` | yes for billing (no default) | Stripe hosted Payment Link; unset means Upgrade opens nothing and shows a non-blocking error. |
| `WXT_REVIEW_RELAY_URL` | **optional** (defaults to `${WXT_BACKEND_URL}/review-player.html`) | The review card's embedded-player relay page. Override it only when the relay must be served from a different origin than the backend — e.g. the e2e harness, which has to serve it over **https**: a page on `https://www.youtube.com` cannot frame an `http://localhost` origin, because the browser blocks mixed content before the request is even made. |

## Layout

- `src/entrypoints/` — `background`, `content/` (main UI incl. the rolling subtitle
  strip), `timedtext-sniffer.content` (MAIN-world json3 capture), `auth/`, `upgrade/`
- `src/lib/` —
  `adapters` (player + navigation seams),
  `capture` (selection → phrase),
  `cards` (account actions),
  `keyboard` (input-focus guards),
  `languages` (picker filtering),
  `messaging` (content ↔ worker clients),
  `navigation` (SPA routing, landing on a moment),
  `player-ui` (mounting inside the player),
  `profile` (profile refresh + polling),
  `review` (spaced-repetition session + due queue),
  `storage` (`chrome.storage` repositories),
  `sync` (backend calls, outbox, merge),
  `theme` (follows YouTube light/dark),
  `translation` (translate + retry),
  `upgrade` (pending upgrade intent),
  `youtube` (mount-readiness boundary);
  plus four loose modules — `config.ts` (the single accessor for build-time config: the
  only reader of the `WXT_*` build vars **among the sources in `src/`**, and it also
  exports `IS_DEV`. `wxt.config.ts:41` reads `WXT_BACKEND_URL` separately, at build time,
  to derive the `host_permissions` origin — rename the var and both have to move, or the
  manifest silently asks for the wrong origin, T-32), **`tuning.ts`** (see below),
  `format-count.ts` (compact card counts), `warm-backend.ts` (cold-start pre-warm)
- `src/stores/` — Pinia stores
- `src/components/` — two folders, and only one of them ships:
  - `redesign/` — the product's Vue surfaces (capture popup, cards panel, control-bar
    pill, rolling subtitles, review sheet and player, settings and auth pages, …)
  - `dev/` — `TranscriptDevOverlay.vue`, a diagnostics overlay that reports the captured
    transcript's timing against playback. It is loaded behind `import.meta.env.DEV` only,
    so it is dropped from a production build entirely — editing it changes nothing a user
    ever sees.

## Turning a knob — `src/lib/tuning.ts`

**Looking for a number that changes how something LOOKS or FEELS? Start in
`src/lib/tuning.ts`.** The margin of the blue highlight over a selected phrase, the
strip's font size, how long "Saved!" stays up, how long we wait for YouTube to settle,
where a deck card decides its text is "long" — one file, one Ctrl-F, sectioned by what
you see on screen rather than by which module used to hold the value (DD-38).

Three things about it worth knowing before you edit:

- **It is not every number, and the exceptions are written down.** Some stayed where
  they are on purpose: **every z-index**, as one class; **routine scoped CSS**, which
  already sits beside the element it styles — that *is* its home; the **subtitle strip's
  geometry** (`bottom`, `height`, `max-width` in `SubtitleReel.vue` /
  `SubtitleSkeleton.vue`); the hardcoded **colours** outside `lib/theme/theme-tokens.css`;
  `ACTION_BADGE_OFF_COLOR`; and the adapter's opacity threshold. That set is a **closed
  list** — DD-38, *"What explicitly does NOT move"*. If a number is not here, read that
  list. It takes ten seconds, and it is the difference between "this file does not cover
  z-index" and "this file cannot be trusted".
- **Do not confuse it with its neighbour `lib/config.ts`.** The pair is the design:
  `config.ts` is what the BUILD injects (backend URL, payment link, dev flag);
  `tuning.ts` is what WE CHOSE.
- **Some of those numbers are coupled to a number somewhere else** — the skeleton's
  geometry to the real strip's, the analytics drain's body size (`MAX_DRAIN_BODY_BYTES`
  in `src/lib/analytics/drain.ts`) to the backend's `MAX_BODY_BYTES`, the translation
  backoff to the alarm period. Every such pair is written down once, in
  `src/lib/tuning.invariants.test.ts`, and that test names the file and the constant when
  it fails. It is the only place a "these two must agree" relation lives.

There is deliberately **no `backend/src/config/tuning.ts`** — the backend's three
tunables stay where they are, and DD-38 says why.

## Tests

```bash
pnpm --filter @say-again/extension test        # Vitest unit tests (colocated)
pnpm --filter @say-again/extension e2e:build   # build + Playwright e2e suite
```

The e2e harness (fake backend on :3100, local YouTube snapshots, its own build in
`.output/chrome-mv3-e2e`) is documented in `e2e/README.md`; the test↔story map is
`e2e/COVERAGE.md`.
