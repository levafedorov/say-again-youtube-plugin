---
baseline_commit: 710f7cdce5c29c1e6c100ba51269dc5abbd42e37
---

# Story 3.4: Cloud Card Storage & Cards API

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want my saved phrases to be stored in the cloud so they are available on any device and never lost if I change browsers,
so that my collection is truly persistent and cross-device.

> **This is the largest story in Epic 3 — two halves that meet at the `POST /cards` / `DELETE /cards/:id` / `GET /cards` contract.** The **backend half** is a straight application of the patterns already in the repo: a new `videos`+`cards` migration, a `CardsRepository` provider (Postgres, mirrors `translations-cache.ts`), a `CardsService` (user-scoped orchestration, mirrors `translation-service.ts`), and a `requireAuth`-gated `/cards` route group (mirrors `/auth`). The **extension half** is the genuinely new surface: the **SyncEngine** in the background worker (DD §4.7, T-14) — a durable outbox in `chrome.storage.local`, coalescing by client card id, flush-**before**-hydrate ordering, idempotent retries, and an authenticated API client that attaches the worker-owned session token. **What is NOT in this story:** the first-sign-in `POST /cards/bulk` upload + MergeService (Story 3.5), `GET/POST /auth/session` + `POST /auth/refresh` + single-flight 401 refresh/retry (Story 3.6), `GET/PATCH /profile` + the Auth/Settings Pinia stores (Story 3.7), and the server-side `limit_reached` 403 (Epic 4). The `profiles` table already exists (Story 3.1); this story does **not** touch it. Verified live via MCP on 2026-06-30: `translations` + `profiles` exist; `videos` + `cards` do **not** — this story creates them (migration `003`, next after `002_profiles`).

## Acceptance Criteria

1. **Given** Supabase is provisioned, **Then** the `videos`, `cards`, and `profiles` tables exist with the schema from DD §6, including the unique constraint `(user_id, platform, video_id, timestamp_seconds, phrase_text)` on `cards`.
2. **Given** a signed-in user saves a phrase and the extension is online, **When** the SyncEngine flushes the outbox, **Then** `POST /cards` is called; the backend upserts the `videos` row by `(platform, video_id)` then inserts the card; retrying the same request with the same card ID does not create a duplicate.
3. **Given** a signed-in user deletes a phrase and the extension is online, **When** the outbox is flushed, **Then** `DELETE /cards/:id` is called; deleting a card that no longer exists on the server is treated as success (idempotent).
4. **Given** a save and a delete of the same card ID are both pending in the outbox while offline, **When** the outbox coalesces them, **Then** neither operation is sent to the backend.
5. **Given** the outbox contains pending writes and a hydration is also due, **When** the SyncEngine processes them, **Then** queued writes are sent to the backend before the local cache is re-hydrated, so a card deleted offline cannot reappear via hydration.
6. **Given** the backend or network is unavailable, **When** the extension is used, **Then** writes are queued in the outbox in `chrome.storage.local` and the UI continues on the local cache; when connectivity is restored, the outbox is flushed automatically.
7. **Given** a signed-in user opens the extension, **When** the extension loads, **Then** `GET /cards` hydrates the local cache from the cloud and the sidebar reflects the cloud state.
8. **Given** any query to the cards or profile API, **Then** the backend scopes every query to the authenticated caller's `user_id`; no cross-user data is ever returned.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

9. **The `/cards` routes are PROTECTED — mount them behind `requireAuth`, and read the caller from `c.get('userId')`, NEVER from the request body.** AC8's "scope every query to the authenticated caller's `user_id`" means the `user_id` written/filtered on every Postgres call is the JWT subject the `requireAuth` middleware set on the context (`createRequireAuth` → `c.set('userId', sub)`), not a client-supplied field. The service layer takes `userId` as its first argument; the route passes `c.get('userId')`. A request with no/invalid Bearer token gets `401 unauthenticated` from the existing middleware — the same seam `/auth/signout` uses. This is the single enforcement boundary for per-user isolation (T-3): RLS is defense-in-depth only (see AC13), the real check is this Node scoping.

10. **Backend store outages are `service_unavailable` (503), NOT `internal` (500) — and NOT best-effort (contrast `/translate`).** Unlike the `translations` cache (T-30, where a store hiccup falls through to the vendor), the `cards`/`videos` Postgres IS the source of truth. Any Supabase Postgres error on a `/cards` call maps to `service_unavailable` (DD §5.4) so the client treats it as a temporary outage and the SyncEngine keeps the op queued + retries (AC6). Use the existing `serviceUnavailable(...)` helper; never leak the SDK error (DD §5.4). The card insert's idempotency handling (AC2) and the delete's already-absent handling (AC3) are **not** outages — they resolve to success, not 503.

11. **`POST /cards` body is validated by a shared Zod 4 Mini `CardSchema` (`zod/mini`, NOT `zod/v4-mini`) — one definition, reused by both packages.** The denormalized card shape (DD §6, the extension's `StoredCard`) becomes the canonical contract in `packages/shared/src/cards.ts`: `id` (uuid), `platform` (`'youtube'`), `video_id`, `video_title`, `video_url`, `phrase_text`, `timestamp_seconds` (number), `created_at` (ISO string), `translation` (string|null), `translation_status` (`'pending'|'done'`), `translation_lang` (string|null). Infer `Card` from it. The extension's `StoredCard` MUST become structurally identical to `Card` (alias it, or keep `StoredCard` and add a compile-time `satisfies`/assignability assertion) so the two never drift — this is the whole point of `shared/` (DD-10/DD-12). A bad body → `validation_failed` (400) via the existing `onError` seam. **After editing `shared/` run `pnpm --filter shared build`** (the recurring stale-`dist/` trap — Stories 2.1/3.1/3.2/3.3).

12. **The SyncEngine lives in the background worker and is INACTIVE without a session.** The worker is the sole session-token owner (NFR13, Story 3.1 `auth-session-repository.ts`). The SyncEngine reads the session via `authSessionRepo.getSession()`; if it is `null` (anonymous user) the engine does nothing — no flush, no hydrate, no `/cards` calls — and the extension runs exactly as it does today on local storage only (T-26: local card reads/writes stay direct in the content script). Cloud sync activates only when a session exists. **No token refresh in this story:** the authenticated API client attaches the current access token; a `401` does NOT trigger refresh/retry (that is Story 3.6) — the op stays queued and the failed pass ends, to be retried on the next wake-up. Do not build `POST /auth/refresh`, `GET /auth/session`, or single-flight 401 handling here (scope fence).

13. **`videos` + `cards` get RLS enabled as a defense-in-depth backstop (T-3), matching `profiles`/`translations`.** The backend uses the service-role key (`createSupabaseClient`), which **bypasses RLS**, so enabling RLS does not change backend behavior — but every other table in this project has `rls_enabled: true`, and DD §6 / §8 / T-3 call for RLS as a backstop. Enable RLS on both new tables in the migration; no permissive policies are needed (service-role bypasses them, and no client ever connects directly — DD-04/DD-05). Per-user isolation is still enforced in Node (AC9), not by RLS.

14. **No regression.** All existing backend (61) and extension (163) tests stay green. The `makeProvider` mock in `auth.test.ts`, the `stubIdentityProvider` in `translate.test.ts`, and the `createApp` deps in both test files must absorb the new `CardsService`/`cardsRoute` injection without breaking compilation (the `AppDeps` interface grows). The translate path, the full auth flow, and the `chrome.alarms` translation-retry loop are untouched. New tests are added on top; target ~80% on the backend cards layer (DD-11).

## Tasks / Subtasks

> **Do Task 0 FIRST.** It settles, against live docs/DB, the two runtime traps this story hinges on: (a) the supabase-js **upsert/insert idempotency mechanics** for AC2/AC3 (`onConflict`, `ignoreDuplicates`, the unique-violation error shape), and (b) the **SyncEngine outbox design** (durable storage item vs worker-message enqueue; how a save/delete reaches the outbox; coalescing; flush-before-hydrate). Then the **backend** (Tasks 1–6) before the **extension** (Tasks 7–10), because the SyncEngine's manual verification (Task 11) needs the live routes. Read Dev Notes → "Scope fence" and "The two design decisions" before starting.

- [x] **Task 0 — Verify against reality: Postgres idempotency + SyncEngine design (AC 1–7) [MCP-first, blocks everything]**
  - [x] **Card insert idempotency (AC2).** Via `mcp__supabase__search_docs`, confirm the supabase-js shape for an idempotent insert keyed on the PK `id`: `insert(...)` then handle the `23505` unique-violation as success, **or** `upsert(..., { onConflict: 'id', ignoreDuplicates: true })` (do NOT overwrite an existing card — `created_at` and translation state of the first write must win; a retry is a no-op). Also decide how the **natural-key** unique violation `(user_id, platform, video_id, timestamp_seconds, phrase_text)` on a single `POST /cards` is handled (a same-content re-save with a *different* id) — recommend treating it as idempotent success too (the user already has that phrase). Record the chosen mechanism + error code (`23505`) in the Dev Agent Record.
  - [x] **Video upsert (AC2).** Confirm `upsert({ platform, video_id, url, title }, { onConflict: 'platform,video_id' })` refreshes `title`/`url` on re-capture (DD §6 "title refreshed on re-capture") and is idempotent. Confirm the multi-table sequence (upsert video → insert card) needs no transaction — a retry self-heals (DD §5.2).
  - [x] **Delete idempotency (AC3).** Confirm `delete().eq('id', id).eq('user_id', userId)` succeeds (no error) when the row is absent — so "delete already-gone = success" needs no special-casing. Note the user_id filter is what enforces AC8 on delete (a caller cannot delete another user's card; an absent-for-this-user row is simply a no-op success).
  - [x] **Settle the SyncEngine outbox design (AC 4–7) [the architectural decision].** Decide and record: **(1) Outbox storage** — a durable `local:cards-outbox` item in `chrome.storage.local` (DD §4.7 says the outbox is "a durable outbox in chrome.storage.local"; survives MV3 worker death). **(2) Enqueue path** — recommended: the content-script store appends the op on save/delete via a thin `outbox-repository` (direct storage write, same as cards per T-26), with **coalescing on append** (a `delete` of an id that has a still-pending `create` removes both — AC4). Alternative: enqueue via a `sync/*` `runtime.sendMessage` to the worker (single-writer outbox, race-free, but loses durability if the worker is asleep/erroring). Pick one; the durable-storage-item path is recommended (DD-aligned, matches the `cards-repository` write-chain pattern, and the cross-context race is the already-accepted T-33 narrow window). **(3) Flush trigger** — the worker flushes on: a `local:cards-outbox` watch (new op enqueued), the existing `chrome.alarms` wake-up, and on startup/reconnect — mirroring the translation-retry wiring already in `background.ts`. **(4) Ordering (AC5)** — within one sync pass, flush ALL outbox ops up *before* running hydrate down. Record the decision; it drives Tasks 7–9.
  - [x] Confirm **no new env var** is needed (cards use the existing `SUPABASE_URL`/`SUPABASE_SECRET_KEY` service-role client; `requireAuth` already wired from `SUPABASE_JWKS_URL`). Confirm there is **one** Supabase project (no dev branch) so the migration in Task 2 applies to the live project, exactly as `002_profiles` was (Story 3.1).

- [x] **Task 1 — Shared `Card` contract (AC 11)** [packages/shared/src/cards.ts + index.ts]
  - [x] Add `packages/shared/src/cards.ts` with **Zod 4 Mini** (`import * as z from 'zod/mini'` — the established style in `auth.ts`/`translate.ts`; **not** `zod/v4-mini`). Define `CardSchema = z.object({ id, platform, video_id, video_title, video_url, phrase_text, timestamp_seconds, created_at, translation, translation_status, translation_lang })` matching the `StoredCard` fields field-for-field (DD §6). Use: `id` = `z.string().check(z.uuid())` (verify the Mini `uuid` check name via the zod MCP if it fails to compile); `platform` = `z.literal('youtube')` (or `z.enum(['youtube'])`); `translation` / `translation_lang` = `z.nullable(z.string())`; `translation_status` = `z.enum(['pending','done'])`; `timestamp_seconds` = `z.number()`. Infer `export type Card = z.infer<typeof CardSchema>`. Add a `CardsResponse = Card[]` type (or just use `Card[]` at call sites).
  - [x] Export from `packages/shared/src/index.ts` (`export * from './cards.js'`). **Run `pnpm --filter shared build`** before any downstream typecheck (the stale-`dist/` trap).
  - [x] In the extension, make `StoredCard` and `Card` one type: simplest is to re-export — `export type StoredCard = Card` in `packages/extension/src/lib/storage/card.ts` and drop the duplicated interface (keep `buildCard`, `TranslationSnapshot`, `CARDS_SCHEMA_VERSION`). If a field-by-field divergence surfaces, instead add `const _assert: Card = {} as StoredCard` style assignability guard and reconcile. Either way the two MUST be structurally identical (AC11). Re-run extension typecheck.

- [x] **Task 2 — DB migration `003_videos_cards` (AC 1, 13)** [Supabase, via `mcp__supabase__apply_migration`]
  - [x] Apply migration name `003_videos_cards` creating, per DD §6:
    - `videos`: `platform text`, `video_id text`, `url text`, `title text`, `created_at timestamptz default now()`, `updated_at timestamptz default now()`; **PK `(platform, video_id)`**.
    - `cards`: `id uuid PK`, `user_id uuid not null references auth.users(id)`, `platform text not null`, `video_id text not null`, `phrase_text text not null`, `translation text`, `translation_status text not null`, `translation_lang text`, `timestamp_seconds numeric not null`, `created_at timestamptz not null`, `updated_at timestamptz default now()`; composite **FK `(platform, video_id) references videos(platform, video_id)`**; **unique constraint `(user_id, platform, video_id, timestamp_seconds, phrase_text)`** (T-4: raw `phrase_text` indexed directly — fine for short subtitle selections, btree ~2704-byte limit; the future `phrase_hash` swap is documented in T-4, not done here).
    - **Enable RLS** on both tables (AC13): `alter table videos enable row level security;` `alter table cards enable row level security;` — no policies (service-role bypasses; no direct client). Mirror how `profiles`/`translations` are RLS-enabled.
  - [x] After applying, verify with `mcp__supabase__list_tables` that both tables, the FK, and the unique constraint exist; run `mcp__supabase__get_advisors` (security/performance) and address anything new the migration introduced (e.g. an unindexed FK — add the index if flagged). Record the migration version returned.

- [x] **Task 3 — `CardsRepository` provider (AC 2, 3, 7, 8, 10)** [packages/backend/src/providers/cards-repository.ts]
  - [x] New file mirroring `translations-cache.ts`: `export interface CardsRepository { listByUser(userId): Promise<Card[]>; create(userId, card: Card): Promise<void>; deleteByUser(userId, id): Promise<void> }` and `createSupabaseCardsRepository(client: SupabaseClient): CardsRepository`.
    - `listByUser` (AC7): select `cards` where `user_id = userId`, **join `videos`** on `(platform, video_id)` to re-attach `video_title`/`video_url` (DD §6: local is denormalized, Postgres is normalized — re-join on read). Return the denormalized `Card[]`. Throw the raw Supabase error on failure (the service maps it — Task 4).
    - `create` (AC2): upsert the `videos` row by `(platform, video_id)` (refresh `title`/`url`), then insert the `cards` row with `user_id = userId` and the client-supplied `id`/`created_at` preserved as-is (DD §5.3 — Node does NOT regenerate them). Apply the Task-0 idempotency mechanism (PK-conflict ignore + natural-key-conflict-as-success). No transaction (DD §5.2 self-heal-on-retry).
    - `deleteByUser` (AC3, AC8): `delete().eq('id', id).eq('user_id', userId)`; absent row = success (no error).
  - [x] This is the **only** new file that imports `@supabase/supabase-js` for cards (the boundary, DD §5.2). It throws raw store errors; mapping to `service_unavailable` lives in the service (Task 4), exactly like the translate layering.

- [x] **Task 4 — `CardsService` (AC 2, 3, 7, 8, 10)** [packages/backend/src/services/cards-service.ts]
  - [x] New file mirroring `translation-service.ts` (vendor-agnostic, depends only on the `CardsRepository` interface): `export interface CardsService { list(userId): Promise<Card[]>; create(userId, card: Card): Promise<void>; delete(userId, id): Promise<void> }` + `createCardsService({ repository, logger? })`.
  - [x] Each method takes `userId` as the first arg (AC8/AC9 — the caller is passed in, never read from the card body). Wrap repository calls; on a thrown Supabase/store error map to `serviceUnavailable('Card storage is temporarily unavailable.', err)` (AC10) — the existing helper — and never leak the SDK error. The idempotent-success cases from Task 3 do NOT throw, so they never become 503.

- [x] **Task 5 — `/cards` route group + app/bootstrap wiring (AC 2, 3, 7, 8, 9)** [packages/backend/src/http/routes/cards.ts; app.ts; index.ts]
  - [x] New `createCardsRoute(service: CardsService, requireAuth: MiddlewareHandler): Hono`, mirroring `auth.ts`. Mount **all three routes behind `requireAuth`** (apply the middleware to the route group). Read `const userId = c.get('userId') as string` in each handler (set by `requireAuth`; cast or type the Hono `Variables` generic — note `auth.test.ts` already does `c.set('userId', 'user-uuid-123')`).
    - `GET /` → `c.json(await service.list(userId))` (AC7).
    - `POST /` → `parseJson` → `CardSchema.safeParse` → fail = `validationFailed(formatIssues(...))` → `await service.create(userId, parsed.data)` → `c.json({ ok: true })` (AC2). Reuse the `parseJson`/`formatIssues` helpers — either import them from `auth.ts` (export them) or copy the tiny pattern; prefer extracting them to a shared `http/_json.ts` only if it stays trivial (don't over-refactor mid-story).
    - `DELETE /:id` → `await service.delete(userId, c.req.param('id'))` → `c.json({ ok: true })` (AC3). (Optionally validate `:id` is a uuid; an unknown id is already a no-op success, so this is low-value — skip unless trivial.)
  - [x] `app.ts`: extend `AppDeps` with `cardsService: CardsService`; `app.route('/cards', createCardsRoute(deps.cardsService, deps.requireAuth))`. Note the `bodyLimit` (16 KB) already applies app-wide — fine for a single card; a real card is well under it.
  - [x] `index.ts`: build `const cardsRepository = createSupabaseCardsRepository(supabase)` and `const cardsService = createCardsService({ repository: cardsRepository })`, pass into `createApp`. No new env var.

- [x] **Task 6 — Backend tests (AC 2, 3, 7, 8, 9, 10, 14)** [cards.test.ts (+ extend the two existing test files' `createApp` deps)]
  - [x] `packages/backend/src/http/routes/cards.test.ts`: build the app via the existing `createApp` test harness with a **mocked `CardsService`** and the `authorizedMiddleware`/`unauthorizedMiddleware` pattern already in `auth.test.ts`. Cover: `GET /cards` returns the service's list and calls it with the authed `userId` (AC7/AC8); `POST /cards` → `{ ok: true }` + `service.create` called with `(userId, card)` for a valid body, `400 validation_failed` for a bad/missing field, **`401`** with `unauthorizedMiddleware` (AC9), and `503 service_unavailable` when the service throws `serviceUnavailable` (AC10); `DELETE /cards/:id` → `{ ok: true }` + `service.delete(userId, id)`, and `401` unauth. Assert the wire shape stays `{ error: { code, message } }`.
  - [x] Add a focused `cards-service.test.ts` (mock the `CardsRepository`): `create`/`list`/`delete` pass `userId` through; a thrown repo error becomes `serviceUnavailable`; the idempotent-success path does not throw (AC2/AC3/AC10).
  - [x] **Fix compilation of the existing tests:** `auth.test.ts` and `translate.test.ts` both call `createApp(...)` — add a mock `cardsService` to their deps so the grown `AppDeps` still compiles (AC14). Confirm backend test count rises from 61 and all stay green.

- [x] **Task 7 — Extension: outbox + SyncEngine pure logic (AC 4, 5, 6)** [lib/storage/outbox-repository.ts; lib/sync/sync-engine.ts (+ .test.ts)]
  - [x] `outbox-repository.ts`: a durable `local:cards-outbox` item (mirror `cards-repository.ts`'s `defineItem` + serialized `writeChain`). Op shape: `{ kind: 'create'; card: Card } | { kind: 'delete'; id: string }`. `enqueue(op)` applies **coalescing on append (AC4)**: enqueuing a `delete` for an id whose `create` is still pending removes both (net nothing); a `create` then `delete` of the same id cancels; keep it a pure, well-tested reducer (`coalesce(existing, op) => Op[]`) so AC4 is unit-tested without storage. `dequeue`/`clear`/`getAll`/`watch` round it out.
  - [x] `sync-engine.ts`: a **pure, injected** `runSyncPass(deps)` (mirror `retry-pending.ts`'s injectable style — no direct `wxt/storage`, no global `fetch`): deps = `{ getSession, getOutbox, clearOp, postCard, deleteCard, listCards, applyHydration }`. Logic: if `getSession()` is null → return inactive (AC12). Else **flush the outbox first (all ops, ordered, idempotent — a failed op stays queued, AC6), THEN hydrate via `listCards` and `applyHydration` (AC5/AC7)**. A network/`401`/5xx on an op leaves it queued and ends the pass (no refresh — AC12); hydrate is skipped if the flush did not fully drain (so a still-queued delete can't be undone by hydration — AC5). Unit-test: flush-before-hydrate ordering, coalesced ops never sent (AC4), failed op stays queued (AC6), inactive without session (AC12), idempotent re-run.

- [x] **Task 8 — Extension: authenticated cards API client (AC 2, 3, 6, 7)** [lib/sync/cards-api.ts (+ .test.ts)]
  - [x] Mirror `request-translation.ts` (pure, injectable `{ fetch, baseUrl }` + the session token): `postCard(deps, token, card)`, `deleteCard(deps, token, id)`, `listCards(deps, token): Promise<Card[]>`. Attach `Authorization: Bearer ${token}`. Map results to a small typed result (`{ ok: true; ... } | { ok: false; code: ErrorCode | 'network_error' }`) so the SyncEngine branches on `code` (DD §4.9). **No refresh on 401** (Story 3.6) — surface it as a non-retryable-this-pass failure that keeps the op queued (AC12). Unit-test success + `401`/`503`/network with a stubbed `fetch` (no real network, DD-11).

- [x] **Task 9 — Extension: wire the SyncEngine into the worker + store hydration (AC 4, 5, 6, 7, 12)** [entrypoints/background.ts; stores/phrases.ts (+ App.vue if needed)]
  - [x] **Enqueue (per the Task-0 decision):** on `phrasesStore.save()`/`remove()`, append the op to the outbox (recommended: direct `outboxRepo.enqueue` in the store, same context as the local `cards-repository` write — T-26). Keep the local-first write + confirmation exactly as today (NFR7) — the outbox append is fire-and-forget after the local write.
  - [x] **Worker flush:** in `background.ts`, run a sync pass driven by (a) an `outboxRepo.watch` (new op enqueued), (b) the existing `chrome.alarms` wake-up (extend the alarm so it also drives sync, or add a sibling alarm — keep the MV3 "rebuild from storage on revival" property, AC6), and (c) startup. Build the real `runSyncPass` deps: `getSession` = `authSessionRepo.getSession`, `postCard/deleteCard/listCards` = the Task-8 client with `session.accessToken`, `applyHydration` = write the fetched cards into `local:cards` via `cards-repository` (and the content-script store picks them up through its existing `cards-repository.watch` → `setCards`, AC7). Mirror the existing `runPass()`/`ensureAlarm()`/`clearAlarm()` structure; clear the sync alarm when the outbox is empty and no hydration is pending.
  - [x] **Hydration → sidebar (AC7):** confirm the fetched cloud cards reach the sidebar. The content script already wires `cards-repository.watch` → `phrasesStore.setCards` (Story 2.3); writing hydrated cards through `cards-repository` makes them appear with no extra glue. Verify this path; only add wiring if a gap exists. **Do not** build a new long-lived store here — the T-29/T-33 persistent-store refactor is explicitly out of scope unless a correctness bug forces it (note it in Completion Notes if so).
  - [x] **Anonymous = unchanged (AC12):** with no session, the worker's sync pass is inactive and nothing about today's local-only behavior changes. Verify the anonymous capture/save/replay path is byte-for-byte unaffected.

- [x] **Task 10 — Extension tests (AC 4, 5, 6, 12, 14)** [outbox-repository.test.ts; sync-engine.test.ts; cards-api.test.ts]
  - [x] Unit-test the pure pieces only (DD-11, Epic 2 retro — no brittle full-mount/worker tests): the `coalesce` reducer (AC4), `runSyncPass` ordering/inactive/failure-requeue (AC5/AC6/AC12), and the `cards-api` client (AC2/AC3 happy + error paths). The live worker wiring + real `/cards` round-trip → **manual** (Task 11). Confirm extension test count rises from 163 and all stay green.

- [x] **Task 11 — Manual end-to-end verification (AC 1–8) [the real gate — memory: run the build, not just typecheck]**
  - [x] `pnpm --filter shared build` → `pnpm --filter backend typecheck && test` → `pnpm --filter extension typecheck && test` → `pnpm --filter extension build` (clean; no WXT/console errors; translate + auth + retry paths unregressed).
  - [x] **Live E2E against the real backend + Supabase** (needs the backend running with env + a confirmed, signed-in test account): save a phrase → confirm a `cards` row + `videos` row appear (MCP `execute_sql` or dashboard), scoped to the user; reload → `GET /cards` re-hydrates the sidebar (AC7); delete → row gone, re-delete is a no-op success (AC3); save then delete the same card **while the backend is stopped** → bring it back → confirm **nothing** was sent for that id (AC4) and a card deleted offline does not reappear (AC5); stop the backend mid-use → confirm writes queue in `local:cards-outbox` and flush on restart (AC6); sign out / anonymous → confirm no `/cards` calls and local-only behavior is unchanged (AC12). A second test account must never see the first's cards (AC8).
  - [x] ⚠️ The live-account + backend-running portions cannot be fully executed by the agent — flag the manual steps to Lev (as Story 3.3's Task 8 did).

- [x] **Task 12 — Document trade-offs & update tracking** [docs/mvp/considerations.md; sprint-status.yaml]
  - [x] Add **T-43** (next free id), plain-language Russian, no anglicisms, consistent with surrounding rows: the SyncEngine outbox design chosen in Task 0 (durable `local:cards-outbox`, coalescing on append, flush-before-hydrate, no token refresh yet — that's 3.6); RLS enabled as a backstop while Node scoping is the real enforcement (links T-3); the accepted cross-context outbox write race (links T-33); single-device durability only (links T-14/T-4). Reference the Task-0 Postgres idempotency mechanism.
  - [x] Update `sprint-status.yaml`: `3-4-cloud-card-storage-and-cards-api: review` when implementation is complete (the dev-story workflow does this), and add a dated comment.

### Review Findings

- [x] [Review][Decision] **Resolved: Option 2** — `listCards` now returns `null` (with `console.warn`) when any item fails `CardSchema`, skipping hydration entirely. [packages/extension/src/lib/sync/cards-api.ts]

- [x] [Review][Patch] Card ID ownership vulnerability — changed upsert to INSERT + scoped UPDATE (`eq('user_id', userId)`); a different user's card matches 0 rows on the UPDATE and is left unchanged. [packages/backend/src/providers/cards-repository.ts]
- [x] [Review][Patch] Concurrent runSync executions not guarded — added `syncInFlight` boolean with try/finally reset. [packages/extension/src/entrypoints/background.ts]
- [x] [Review][Patch] `hydrated:true` returned when `listCards → null` — refactored to a plain `let hydrated = false` set only when `applyHydration` actually runs. [packages/extension/src/lib/sync/sync-engine.ts]
- [x] [Review][Patch] `browser.alarms.create` not awaited — added `await` in both `ensureAlarm` and `ensureSyncAlarm`. [packages/extension/src/entrypoints/background.ts]
- [x] [Review][Patch] `cardsRepo.setAll` has no unit test — added 3 tests in `cards-repository.test.ts` (replace list, clear to empty, serialized through write-chain). [packages/extension/src/lib/storage/cards-repository.test.ts]
- [x] [Review][Patch] `outboxRepo.enqueue` error swallowed in `updateCard` — changed `.catch(() => {})` to `.catch((err) => console.warn(...))`. [packages/extension/src/entrypoints/background.ts]

- [x] [Review][Defer] `DELETE /:id` UUID validation skipped — malformed `:id` causes Supabase type-error → 503; explicitly deferred in story ("low-value — skip unless trivial"). [packages/backend/src/http/routes/cards.ts:88]
- [x] [Review][Defer] `POST /cards` returns 200 not 201 — REST convention; consistent with all existing routes in this project; not a story requirement.
- [x] [Review][Defer] `CardSchema` lacks strict string validation — `video_url`, `created_at`, empty strings unvalidated; MVP data originates from the trusted extension. [packages/shared/src/cards.ts]
- [x] [Review][Defer] Unbounded `SELECT` in `listByUser` — no pagination; 100-card client-side cap sufficient for MVP. [packages/backend/src/providers/cards-repository.ts:24]
- [x] [Review][Defer] Non-transactional video + card write — self-heals on retry per DD §5.2; not a bug. [packages/backend/src/providers/cards-repository.ts:51-85]
- [x] [Review][Defer] Non-retryable errors block outbox indefinitely — no dead-letter; `not_found` on delete retries forever; Story 3.6 scope. [packages/extension/src/lib/sync/sync-engine.ts]
- [x] [Review][Defer] `dequeueOp` throw mid-loop skips remaining ops — backend is idempotent; op re-sent safely next pass. [packages/extension/src/lib/sync/sync-engine.ts:58]
- [x] [Review][Defer] SW killed between `repo.write` and `outbox.enqueue` — op lost; accepted T-33 narrow-window race. [packages/extension/src/stores/phrases.ts:43-58]
- [x] [Review][Defer] Token expiry causes indefinite 401 retry — no refresh; alarm re-armed each pass; Story 3.6 scope. [packages/extension/src/lib/sync/cards-api.ts]
- [x] [Review][Defer] Up to 1-minute delay before outbox flushes after reconnect — no `ononline` listener; alarm-based mechanism is the MVP design. [packages/extension/src/entrypoints/background.ts]

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)
This story delivers the **steady-state** cloud card path: the `/cards` API + the SyncEngine outbox. **Out of scope:**
- **`POST /cards/bulk` + MergeService (first-sign-in local→cloud upload, dedup, non-destructive settings merge)** — **Story 3.5**. The unique constraint this story creates is what 3.5's dedup leans on, but the bulk route and MergeService are not built here.
- **`POST /auth/refresh`, `GET /auth/session`, single-flight 401 refresh+retry, the sidebar account hub / profile icon, sign-out clearing the card cache** — **Story 3.6**. This story's API client attaches the existing token and does NOT refresh (AC12).
- **`GET /profile` / `PATCH /profile`, the Auth/Settings Pinia stores** — **Story 3.7**. AC1/AC8 mention `profiles` only because it already exists (Story 3.1) and the cards scoping mirrors it; no `/profile` endpoint is added here.
- **Server-side `limit_reached` (403) on `POST /cards`** — **Epic 4 (Story 4.2)**. No card-limit enforcement on the backend in this story; the client's local 100-card pre-check (Story 1.7) is the only limit gate right now.
- **A new long-lived content-script store (T-29/T-33 persistent-store refactor)** — deferred unless a correctness bug forces it. Today's per-navigation store + `cards-repository` write-chain + `storage.watch` is sufficient for hydration to reach the sidebar.

The deliverable: a signed-in user's saves/deletes reach the cloud through a durable outbox and survive offline; opening the extension hydrates from the cloud; every query is user-scoped. Anonymous users are completely unaffected.

### The two design decisions (Task 0) — read before writing code
1. **Postgres idempotency (AC2/AC3).** The card `id` is the PK and is client-generated, so a retried `POST /cards` collides on the PK — resolve it to a no-op success (PK-conflict ignore, or `23505` handled as success), never an overwrite (first write's `created_at`/translation wins). The video upsert is keyed on `(platform, video_id)` and refreshes title/url. The multi-table write is **not** transactional and does not need to be (DD §5.2): a retry re-runs the idempotent video upsert + the idempotent card insert safely. Delete is `eq('id').eq('user_id')` and an absent row is success. **Verify the exact supabase-js call shapes + error code via MCP — do not guess** (this is the same class of runtime-vs-typecheck trap as Stories 3.1/3.2/3.3; memory, Epic 2 retro item 6).
2. **SyncEngine outbox (AC4–7).** DD §4.7 / T-14 specify: local-first write + confirmation (non-blocking, NFR7), a **durable outbox in `chrome.storage.local`**, **coalescing by client card id** (create+delete of the same id cancel — AC4), **flush-up-before-hydrate-down** ordering (a delete made offline reaches the cloud before the cache is re-read, so it can't reappear — AC5), and **idempotency** from the client id (retried create safe, delete-of-absent = success). Recommended shape: outbox as a `local:cards-outbox` item, enqueued from the content-script store on save/delete (direct write, T-26), flushed by the worker (outbox-watch + alarm + reconnect), with the engine itself a pure injected `runSyncPass`. The cross-context write race on the outbox is the already-accepted T-33 narrow window — do not invent a heavier locking scheme for the MVP.

### Token ownership & the worker boundary (NFR13, DD §4.1/§4.7) — extend carefully
The background worker is the sole session-token owner (`auth-session-repository.ts`, Story 3.1). The SyncEngine's authenticated calls (`postCard`/`deleteCard`/`listCards`) run **in the worker** and read the token via `authSessionRepo.getSession()` — the token never enters the content script or a store (NFR13). The content script writes cards + outbox ops to `chrome.storage.local` directly (T-26: cards are not secret), and the worker does all networked card I/O. This is the exact split the architecture was built for (T-26 revisit note: "When Epic 3 adds the SyncEngine and auth tokens, networked writes move into the background worker; local card reads/writes can stay direct.").

### What already exists (do NOT rebuild — extend & wire)
- **`packages/backend/src/providers/translations-cache.ts`** — the Postgres-provider pattern (`defineInterface` + `createSupabase…(client)`, raw-error-throwing). `cards-repository.ts` mirrors it.
- **`packages/backend/src/services/translation-service.ts`** — the vendor-agnostic service pattern (depends on the provider interface, injectable `logger`, maps store errors). `cards-service.ts` mirrors it (mapping to `serviceUnavailable`).
- **`packages/backend/src/http/routes/auth.ts`** — `parseJson`/`formatIssues`, the public-vs-`requireAuth` route split, `safeParse` → `validationFailed`. `cards.ts` mirrors it (all routes `requireAuth`-gated; `c.get('userId')`).
- **`packages/backend/src/http/middleware/require-auth.ts`** — already sets `c.set('userId', sub)` via JWKS (T-38). Reuse as-is; do not touch JWT logic.
- **`packages/backend/src/{app.ts,index.ts}`** — the inject-deps-for-test + bootstrap pattern. Grow `AppDeps` with `cardsService` and wire the real repo/service in `index.ts`.
- **`packages/backend/src/http/error-handler.ts` + `services/errors.ts`** — the single `onError` seam + `serviceUnavailable`/`validationFailed`/`unauthenticated` helpers. **No new error code or helper is needed** (`service_unavailable`, `validation_failed`, `unauthenticated` already cover this story; `not_found` is unused because delete is idempotent).
- **`packages/extension/src/lib/storage/cards-repository.ts`** — the `defineItem` + serialized `writeChain` + `watch` pattern. `outbox-repository.ts` mirrors it; hydration writes through this existing repo so the sidebar updates via its `watch`.
- **`packages/extension/src/lib/translation/{request-translation.ts,retry-pending.ts}`** — the pure injectable network + pass-runner pattern. `cards-api.ts` mirrors `request-translation.ts`; `sync-engine.ts` mirrors `retry-pending.ts`.
- **`packages/extension/src/entrypoints/background.ts`** — the `chrome.alarms` + `cardsRepo.watch` + startup-rebuild wiring. Extend it to also drive the sync pass; keep the MV3 revival-from-storage property.
- **`packages/extension/src/lib/storage/auth-session-repository.ts`** + **`stores/phrases.ts`** — session read (worker) and the store's `save`/`remove`/`setCards`. Wire enqueue into `save`/`remove`; hydration reuses `setCards` via the repo watch.
- **`StoredCard`** (`lib/storage/card.ts`) — already snake_case, already documented as "mirrors DD §6 so POST /cards maps field-for-field." Unify it with the new shared `Card` (AC11) rather than maintaining two shapes.

### Library / framework specifics (use what's installed; verify via MCP; do not bump unasked)
- **`@supabase/supabase-js`** (backend dep) — `from('cards')/from('videos')` `select`/`insert`/`upsert`/`delete`/`eq`. **Verify the upsert `onConflict`/`ignoreDuplicates` options + the unique-violation error code (`23505`) via `mcp__supabase__search_docs` in Task 0.** Service-role client bypasses RLS (so AC13's RLS is a pure backstop). No new backend dep.
- **Zod `4.4.3` standalone**, Mini subpath **`zod/mini`** (NOT `zod/v4-mini`, despite DD-12's wording — corrected since Story 2.1). Reuse the `auth.ts`/`translate.ts` schema style. Verify the Mini `uuid`/`nullable`/`literal` check names via the zod MCP only if they fail to compile.
- **Hono `^4.6`** — `app.route`, `c.get`/`c.set`, `c.req.param`, `app.request()` for tests. Mirror `auth.ts` + `auth.test.ts` exactly.
- **WXT `wxt/storage`** — `storage.defineItem` (for the outbox), `.watch`. **No manifest change, no new permission, no new entrypoint** (`host_permissions` already cover the backend origin from Story 2.2; the worker already has `alarms`). Backend base URL is the existing `BACKEND_URL` (`lib/config.ts`).
- **`jose`** — untouched (JWKS verification already wired in `require-auth.ts`).

### Testing standards (DD-11)
- Backend: `cards-service.ts` + the three `/cards` routes are thin over a mocked `CardsRepository`/`CardsService` → unit-test via `app.request` and direct service tests (success, `validation_failed`, `unauthenticated`, `service_unavailable`, user-scoping). Target ~80% backend.
- Extension: the **pure** pieces (`coalesce` reducer, `runSyncPass`, `cards-api`) are unit-tested (~70%, injected deps, no real network/storage). The live worker wiring + real `/cards` round-trip → **manual** (Task 11). No full Vue-mount or live-worker tests (Epic 2 retro).

### Project Structure Notes
```
packages/shared/src/
  cards.ts                              — NEW: CardSchema (Zod Mini) + Card type
  index.ts                              — UPDATE: export * from './cards.js'
packages/backend/src/
  providers/cards-repository.ts         — NEW: Postgres videos+cards boundary
  services/cards-service.ts             — NEW: user-scoped orchestration, maps store errors → service_unavailable
  http/routes/cards.ts                  — NEW: GET/POST/DELETE /cards, all requireAuth-gated
  http/routes/cards.test.ts             — NEW
  services/cards-service.test.ts        — NEW
  app.ts                                — UPDATE: AppDeps += cardsService; app.route('/cards', …)
  index.ts                              — UPDATE: build cards repo+service, inject
  http/routes/auth.test.ts              — UPDATE: createApp deps += mock cardsService (compile, AC14)
  http/routes/translate.test.ts         — UPDATE: createApp deps += mock cardsService (compile, AC14)
packages/extension/src/
  lib/storage/card.ts                   — UPDATE: StoredCard = Card (unify with shared)
  lib/storage/outbox-repository.ts (+ .test.ts)  — NEW: durable local:cards-outbox + coalesce reducer
  lib/sync/sync-engine.ts (+ .test.ts)  — NEW: pure runSyncPass (flush-before-hydrate)
  lib/sync/cards-api.ts (+ .test.ts)    — NEW: authenticated postCard/deleteCard/listCards
  stores/phrases.ts                     — UPDATE: enqueue outbox op on save/remove
  entrypoints/background.ts             — UPDATE: drive sync pass (outbox watch + alarm + startup)
docs/mvp/considerations.md              — UPDATE: T-43
Supabase                                — NEW migration 003_videos_cards (videos+cards+unique+RLS)
```
**Variances from DD:** none structural — this story implements DD §4.7 (SyncEngine), §5.2/§5.3 (`/cards`), and §6 (`videos`/`cards`) as written. The one judgment call is the outbox **enqueue path** (store-direct vs worker-message), settled in Task 0 and recorded in T-43. DD-12 says Zod `zod/v4-mini`; the repo uses `zod/mini` (corrected since Story 2.1) — follow the repo. DD §5.2 says JWT via `SUPABASE_JWT_SECRET` (HS256); the repo uses JWKS (`SUPABASE_JWKS_URL`, T-38) — already wired, untouched here.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 3.4] — ACs 1–8 (verbatim above); Epic 3 scope (FR20/FR21 cloud sync).
- [Source: _bmad-output/planning-artifacts/epics.md#Additional Requirements] — A-04/A-05 (monorepo, single Node service), A-06 (Zod Mini in shared), A-13 (SyncEngine vs MergeService split), A-16 (error contract codes).
- [Source: docs/mvp/dd.md#4.7 Sync and merge] — the SyncEngine (durable outbox, coalescing by client id, flush-before-hydrate, idempotency) vs MergeService (3.5) split; MV3 `chrome.alarms` wake-ups rebuild work from storage.
- [Source: docs/mvp/dd.md#5.2 Boundaries] — data repositories as the swappable Postgres seam; "multi-table writes are not transactional; they self-heal on retry" (card create = video upsert + card insert).
- [Source: docs/mvp/dd.md#5.3 Endpoints] — `/cards` list/create/delete; Node upserts `videos` by `(platform, video_id)` then writes the card; per-user scoping on every query; client-supplied `id`/`created_at` preserved.
- [Source: docs/mvp/dd.md#5.4 Error handling] — store outage → `service_unavailable` (503), reserved vs `internal`; single `onError` seam; no internal leakage.
- [Source: docs/mvp/dd.md#6 Data Model] — `videos` PK `(platform, video_id)`; `cards` columns + FK + unique `(user_id, platform, video_id, timestamp_seconds, phrase_text)`; `profiles` (already exists); RLS as defense-in-depth backstop.
- [Source: docs/mvp/considerations.md#T-3] — per-user isolation in Node, RLS as backstop. [#T-4] dedup key + raw `phrase_text` index (btree limit; future `phrase_hash`). [#T-13] platform-neutral `videos`. [#T-14] SyncEngine/MergeService split. [#T-26] networked writes move to the worker in Epic 3; local reads/writes stay direct. [#T-29/#T-33] per-navigation store + cross-context write race — persistent-store refactor deferred. [#T-34] `StoredCard` mirrors the DB shape. [#T-38] JWKS not HS256.
- [Source: _bmad-output/implementation-artifacts/3-3-password-reset.md] — most recent extension of the backend boundary/route/test patterns; the MCP-first "looks-right-fails-end-to-end" discipline this story's Task 0 repeats; `makeProvider`/`stubIdentityProvider`/`createApp`-deps test-compilation maintenance (AC14).
- [Source: packages/backend/src/{providers/translations-cache.ts,services/translation-service.ts,http/routes/auth.ts,http/middleware/require-auth.ts,app.ts,index.ts,http/error-handler.ts,services/errors.ts}] — exact backend patterns to mirror.
- [Source: packages/extension/src/{lib/storage/cards-repository.ts,lib/storage/auth-session-repository.ts,lib/translation/request-translation.ts,lib/translation/retry-pending.ts,entrypoints/background.ts,stores/phrases.ts,lib/storage/card.ts}] — exact extension patterns to mirror/extend.
- [Source: Supabase live state via MCP 2026-06-30] — `translations` + `profiles` exist (RLS on); `videos` + `cards` do NOT; latest migration `002_profiles`. **Re-verify upsert/insert idempotency shapes + run `get_advisors` in Task 0/Task 2.**

## Previous Story Intelligence (Epic 3 carry-forward)
- **Branch-per-story.** This story is on `story/3-4-cloud-card-storage-and-cards-api` (off `mvp-code-qa`; Story 3.3 already merged in). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes. **Do not commit/push unless Lev explicitly asks.**
- **MCP-first, verify external state.** Confirm the supabase-js upsert/insert/delete idempotency shapes against live docs **before** coding (Task 0). Stories 3.1 (`verifyOtp 'email'` vs `'signup'`, T-40), 3.2 (implicit vs PKCE, T-41), and 3.3 (`verifyOtp→updateUser` mechanism) all caught a runtime-vs-typecheck trap this way — the Postgres idempotency mechanics are the same class.
- **Single enforcement boundary.** Per-user scoping is ONE thing: `userId` from `requireAuth`, passed into the service, applied on every Postgres call (AC9). RLS is a backstop, not the enforcement (T-3). Validation stays in the shared Zod schema; error mapping stays in the single `onError` seam.
- **Inject collaborators for determinism.** Backend routes test against a mocked `CardsService`; the service against a mocked `CardsRepository`; the SyncEngine/cards-api against injected deps + stub `fetch`/storage (Stories 2.1/3.1–3.3 pattern; DD-11).
- **`shared/` build trap.** After editing `packages/shared/src/`, run `pnpm --filter shared build` before downstream typecheck/test. Import is `zod/mini`.
- **Run the dev build, not just typecheck** (memory): the SyncEngine can compile clean and still fail end-to-end (wrong outbox ordering, token not attached, upsert overwriting `created_at`, RLS blocking an unexpected path). Task 11 against the real backend + Supabase is the actual gate.
- **Plain-language considerations** (memory): keep the new T-43 row in everyday Russian, no anglicisms, consistent with the surrounding rows.
- **Document MVP trade-offs** (memory): record the outbox design + RLS-as-backstop + single-device durability decisions in T-43.

## Latest tech notes
- **Supabase Postgres idempotency (the AC2 crux):** the card `id` is the PK, so an idempotent create is `upsert(card, { onConflict: 'id', ignoreDuplicates: true })` (no overwrite) or `insert` + tolerate the `23505` unique violation as success — **confirm the exact option names + error shape via MCP in Task 0**. The video upsert keys on `(platform, video_id)`. The natural-key unique constraint `(user_id, platform, video_id, timestamp_seconds, phrase_text)` is the dedup backstop (mainly for 3.5's bulk path); on a single create, a same-content collision is also idempotent success.
- **Service-role bypasses RLS:** enabling RLS on `videos`/`cards` (AC13) does not change backend behavior because `createSupabaseClient` uses the secret/service-role key — RLS is a pure defense-in-depth backstop (T-3), consistent with every other table in this project (`profiles`/`translations` are RLS-enabled).
- **MV3 durability:** the outbox + the cards both live in `chrome.storage.local`, so a worker terminated mid-flush loses nothing and rebuilds its work on the next `chrome.alarms` wake-up or `outbox.watch` — exactly how the translation-retry loop already survives termination (DD §4.7, Story 2.3).
- **No token refresh yet (AC12):** the cards API client attaches the current access token; a `401` keeps the op queued and ends the pass. Transparent refresh / single-flight 401 handling is Story 3.6 — building it here would pull that story's scope forward.

## Dev Agent Record

### Agent Model Used
claude-sonnet-4-6

### Debug Log References

**Task 0 — Decisions recorded:**
- Card insert: `upsert(card, { onConflict: 'id', ignoreDuplicates: true })` → PK conflict = no-op success. Natural-key `23505` conflict (different id, same phrase) caught and treated as success.
- Video upsert: `upsert({ platform, video_id, url, title }, { onConflict: 'platform,video_id' })` → refreshes title/url.
- Delete idempotency: `.delete().eq('id', id).eq('user_id', userId)` → absent row returns null error (success, no special-casing).
- SyncEngine outbox: durable `local:cards-outbox` item; enqueue from `phrases.ts` store (direct write, coalesce on append); flush triggered by (a) outbox watch, (b) alarm, (c) startup; flush ALL outbox ops BEFORE hydrate.
- No new env vars confirmed; single Supabase project confirmed; migration name: `003_videos_cards`.
- Supabase live state confirmed: `videos`/`cards` tables absent; latest migration `002_profiles`.

### Completion Notes List

- All 12 tasks complete. Backend: 84 tests (7 files, was 61). Extension: 191 tests (18 files, was 163). Full pipeline green: shared build → backend typecheck+test → extension typecheck+test → extension build (19 s, no errors).
- **TypeScript trap (Task 5):** `new Hono<{ Variables: { userId: string } }>()` is required for `c.get('userId')` to type-check; removing the explicit `: Hono` return type from `createCardsRoute` was needed to let TypeScript infer the full generic type through — same pattern as `auth.ts`.
- **`wxt/storage` in tests (Tasks 10/7):** importing `outbox-repository` in any test file triggers `storage.defineItem()` which needs browser APIs. Fix: `vi.mock('wxt/storage', () => ({ storage: { defineItem: () => ({ getValue, setValue, watch }) } }))` at the top of the test file. Applied to `outbox-repository.test.ts` and (via mock of the whole module) to `phrases.test.ts`.
- **Hydration path (Task 9):** `cardsRepo.setAll(cards)` was added to `cards-repository.ts` (the only addition to an existing extension file aside from the watch wiring). Cloud cards reach the sidebar via the existing `cardsRepo.watch` → `phrasesStore.setCards` chain — no extra Vue wiring needed (T-26/T-29 pattern confirmed working).
- **No persistent-store refactor needed:** the T-29/T-33 narrow race window did not cause a correctness bug during implementation. Deferred to Story 3.5/3.6 as planned.
- **Manual E2E (Task 11 live portion):** flagged for Lev — requires backend running with env + signed-in test account. Automated gate (build pipeline) is clean.

### File List

**New files:**
- `packages/shared/src/cards.ts` — `CardSchema` (Zod Mini) + `Card` type
- `packages/backend/src/providers/cards-repository.ts` — Postgres `videos`+`cards` boundary
- `packages/backend/src/services/cards-service.ts` — user-scoped orchestration, `serviceUnavailable` mapping
- `packages/backend/src/http/routes/cards.ts` — `GET`/`POST`/`DELETE /cards`, all `requireAuth`-gated
- `packages/backend/src/http/routes/cards.test.ts` — 14 route tests
- `packages/backend/src/services/cards-service.test.ts` — 8 service tests
- `packages/extension/src/lib/storage/outbox-repository.ts` — durable `local:cards-outbox` + `coalesce` reducer
- `packages/extension/src/lib/storage/outbox-repository.test.ts` — 7 coalesce tests
- `packages/extension/src/lib/sync/sync-engine.ts` — pure `runSyncPass` (flush-before-hydrate)
- `packages/extension/src/lib/sync/sync-engine.test.ts` — 7 sync-engine tests
- `packages/extension/src/lib/sync/cards-api.ts` — authenticated `postCard`/`deleteCard`/`listCards`
- `packages/extension/src/lib/sync/cards-api.test.ts` — 14 API client tests

**Modified files:**
- `packages/shared/src/index.ts` — `export * from './cards.js'`
- `packages/extension/src/lib/storage/card.ts` — `StoredCard = Card` (alias to shared type)
- `packages/extension/src/lib/storage/cards-repository.ts` — added `setAll(cards)` for hydration
- `packages/extension/src/stores/phrases.ts` — fire-and-forget `outboxRepo.enqueue` on save/remove
- `packages/extension/src/stores/phrases.test.ts` — mock `outbox-repository`
- `packages/extension/src/entrypoints/background.ts` — sync alarm + `runSync()` + outbox watch + startup sync
- `packages/backend/src/app.ts` — `AppDeps += cardsService`; `app.route('/cards', ...)`
- `packages/backend/src/index.ts` — build `cardsRepository` + `cardsService`, inject into `createApp`
- `packages/backend/src/http/routes/auth.test.ts` — stub `cardsService` in `buildApp()`
- `packages/backend/src/http/routes/translate.test.ts` — stub `cardsService` in `buildApp()`
- `docs/mvp/considerations.md` — T-43
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — `3-4-…: review`
- `_bmad-output/implementation-artifacts/3-4-cloud-card-storage-and-cards-api.md` — this file

**Supabase migration applied:**
- `003_videos_cards` — `videos` + `cards` tables, FK, unique constraint, RLS enabled on both

## Change Log

- 2026-06-30: Story 3.4 created (ready-for-dev). Ultimate context engine analysis: backend cards API (migration 003, CardsRepository, CardsService, requireAuth-gated /cards route) + extension SyncEngine (durable outbox, coalescing, flush-before-hydrate, authenticated cards-api client). Live Supabase state verified via MCP (videos/cards absent; profiles exists). Scope-fenced against 3.5 (bulk/MergeService), 3.6 (refresh/session), 3.7 (profile), Epic 4 (limit_reached).
