# Batch journal — batch/config-and-stack-audit

**Opened:** 2026-08-11
**In it:** One tuning-config home for the project's adjustable constants, plus a stack best-practices audit of extension + backend and the behaviour-preserving fixes it justifies

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

One source only: Lev's message of 2026-08-11 — *"walk the backend and the extension, see what
technologies are used, read their docs through their MCP or context7, look at best practices,
review our codebase and do a refactor — one of the things that must come out of it is a
configuration file collecting the project's tuning constants, e.g. the margin of the
highlighted phrase."*

`prod-reports/` is empty (README only). The extension is not public, so there are no user
complaints. Nothing else enters this batch (§13.10).

## The scope call the orchestrator made, and why

"Do a refactor" is unbounded, and this codebase is 250-odd files in which every constant
already carries a paragraph of rationale. Three fences were set at intake, before anything was
distributed:

1. **The batch is behaviour-preserving.** Nothing a user can see changes. That is the
   acceptance bar for every item, which is also what keeps Lev's manual pass short (§13.10.2):
   the whole check-list is "prove nothing moved".
2. **A tuning home, not a constants dump.** Only the knobs a human turns by eye or by
   judgement move. DOM selectors, message-channel names, storage keys, RPC names and schema
   versions stay where they are — a selector inside a file called "tuning" invites somebody to
   tune it.
3. **The stack audit fixes only what it can prove.** A documented, deliberate deviation
   (`dd.md` DD-01…DD-37) is not a finding. Anything the audit finds that is NOT
   behaviour-preserving is written down and deferred, not done here.

## Baseline (batch cut from `main` @26f8ed8)

Taken before any change, so "behaviour-preserving" is measurable rather than asserted:
`pnpm -r typecheck` green · `pnpm -r test` green, extension **1526 passed / 27 skipped** ·
`pnpm test:scripts` green, **176 passed**.

## Research stage — done, 2026-08-11

Three read-only agents, in parallel, on the batch branch. Reports are working state and live outside
the repo (session scratchpad, `scratchpad/audit/`): `constant-inventory.md`,
`extension-stack-audit.md`, `backend-stack-audit.md`. Anything from them that deserves to outlive the
batch goes to `deferred-work.md` or `dd.md`, never to this journal.

**Docs were read through MCP, not from memory**, as `CLAUDE.md` requires: context7 for WXT, Vue, Pinia,
reka-ui, Vitest, Hono, jose, stripe-node, @google-cloud/translate; the Supabase MCP for Supabase; the
Zod v4 MCP for the Mini API.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| A | The tuning-config home | Every value in the agreed set has exactly ONE definition site, inside the tuning home, with its rationale comment intact. Every current value is byte-identical to today's — this is a move, not a retune. `pnpm -r typecheck` green, `pnpm -r test` green with the same 1526 passing extension tests, `pnpm test:scripts` green, the e2e suite green. Public interface: the architect's DD (see below). | A — wave 1 |
| B | Backend stack hygiene | The five documented deviations the vendors' own docs name (jose `algorithms`+`issuer`, Hono `HTTPException` in `onError`, `createMiddleware` context typing, one shared Zod-issue formatter instead of four copies, Supabase `detectSessionInUrl:false`) are closed. No endpoint's request or response contract changes; every existing backend test passes with its assertions untouched. | B — wave 1 |
| C | Close the `.vue` typecheck gap | `pnpm --filter @say-again/extension typecheck` type-checks all 22 SFCs (8 783 lines that `tsc` currently never reads) and is green — which requires resolving the five real type errors `vue-tsc` finds today. CI gains the same coverage. The dead `lucide-vue-next` dependency is gone. Nothing a user sees changes. | C — wave 2 |
| D | Light-theme legibility of the soft accent | On a light-themed YouTube, the five surfaces that hardcode `#8cc8ff` read as clearly as the ones that use `var(--sa-accent-soft)`. The token already swaps to `#3ea6ff` in light theme for exactly this reason; the copies do not follow it. | D — wave 2 |

**Why item D is in the batch at all**, when the rest of the ~90-site token sweep is not: it is the one
part of that sweep that leaves a user on a visibly broken path, and §13.8 forbids deferring those. The
other ~85 sites are invisible drift and are deferred with the rest of the sweep.

## Routing of discovery (§13.3 — found, not commissioned, therefore NOT built here)

The batch does not grow (§13.10.1). These go to the registers and to Lev at the checkpoint. The first
three are serious enough that they are being told to him immediately rather than held.

| Finding | Where | Routed |
|---|---|---|
| Per-IP rate limiter bypassable with one caller-supplied header — defeats the OTP brute-force guard | `backend/src/http/middleware/rate-limit.ts:44-57` | DW, **security**, next batch's first item |
| Stripe webhook writes subscription status with no ordering guard — a retried stale event can restore Pro to a cancelled account | `backend/src/services/subscription-service.ts:220-225` | DW, **money** |
| `POST /cards/bulk` caps the body at 16 KB but the client may send 100 cards ≈ 68 KB — sign-in merge fails forever above ~24 cards, and the hydrate then wipes signed-out cards | `backend/src/app.ts:62` vs `shared/src/cards.ts:125` | DW, **data loss** |
| Eleven `role="button"` elements have no `tabindex`; "Go Pro" and "Sign in" are unreachable by keyboard | 6 components, listed in the audit | DW, accessibility |
| Four `role="dialog"` surfaces have no focus containment; the one Reka switch has no accessible name | `SettingsWindow`, `FirstRunLanguageWindow`, `ReviewSheet`, `CapturePopup` | DW, accessibility |
| `tsconfig` uses `moduleResolution: bundler` for a service with no bundler — an extensionless import compiles green and crashes at container start | `backend/tsconfig.json`, `shared/tsconfig.json` | DW |
| No `SIGTERM` handler — Cloud Run cuts in-flight requests on every deploy and scale-in | `backend/src/index.ts:153-164` | DW |
| The rest of the design-token sweep: ~85 hardcoded colours restating `theme-tokens.css`, four different success greens, a `.tip` block triplicated and already drifted | ~15 components | DW |
| `CardsPanel.vue:318` defaults the `email` prop to a real personal address, compiled into the shipped bundle | `CardsPanel.vue:318,320,322` | fast-fix, queued behind the batch (§13.11) |
| The free-tier limit `100` written down nine times outside `FREE_CARD_LIMIT`; OTP length `6` seven times; `password.length >= 8` three times | listed in the audit | DW |
| `jose` 5→6 and `vitest` 2→4 are each behind; `pinia` is two majors behind | `packages/*/package.json` | DW |

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
