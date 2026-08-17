# Batch journal — batch/throttle-bulk-billing

**Opened:** 2026-08-12
**In it:** DW-7 client-IP trust for rate limiting; DW-147 bulk upload exceeds the 16 KB body cap; DW-44 Stripe event ordering and duplicate journal

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

Three sources checked on 2026-08-12, one queue:

- **Lev's message in session** — the three items below, named explicitly and in this order.
- **`prod-reports/`** — contains its `README.md` and nothing else. No production report is
  waiting, so it contributes nothing to this batch.
- **User complaints** — none received; the store listing went public 2026-08-08 and no
  complaint has reached the project.

The batch is closed at three items (§13.10). Anything discovered from here on is routed by §7
— a `DW-xx` or a next-batch item — never added.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| 1 | **DW-7** — the rate limiter keys on a header the caller controls, so it throttles nobody | A1–A6 below | `fix/trusted-client-ip` |
| 2 | **DW-147** — `POST /cards/bulk` cannot fit the payload the client is allowed to send, and the failure deletes the user's cards | B1–B7 below | `fix/bulk-upload-capacity` |
| 3 | **DW-44** — Stripe events are applied in arrival order, so an out-of-order delivery writes the wrong subscription status | C1–C6 below | `fix/stripe-event-ordering` |

### Item 1 — DW-7, client identity for rate limiting

**Today.** `getClientKey` (`packages/backend/src/http/middleware/rate-limit.ts:44-57`) takes
`x-forwarded-for` and uses its **first** entry. Cloudflare appends rather than replaces, and
our edge Worker copies inbound headers verbatim, so that first entry is whatever the caller
typed. Rotating one header string per request makes every request a new client, and every
policy in the service — `auth/confirm-email` and `auth/password-update` (10 / 15 min, both
gating a six-digit OTP), `auth/signin` (10 / 15 min), `auth/password-reset` (5 / h, our own
sending domain), `/translate` (30 / min, paid vendor) — stops binding.

**Acceptance:**

- **A1.** A request carrying a forged `X-Forwarded-For` is keyed by an identity the caller
  cannot influence. Two requests from the same real client with different forged
  `X-Forwarded-For` values share one counter and the second is throttled at the limit.
- **A2.** Two requests from genuinely different clients never share a counter — the fix must
  not collapse all callers into one key. There is a test that fails if it does.
- **A3.** The trusted identity is carried by a header **our own edge sets**, and any inbound
  copy of that header is discarded before it can be read. A test asserts that a caller
  sending that header itself does not get to choose their key.
- **A4.** With no trusted-identity source configured, behaviour is exactly today's — the unit
  suite, local dev and the e2e harness see no change. The switch is configuration, not a code
  path that has to be guessed at runtime.
- **A5.** The edge side of the contract is written down where the deploy reads it
  (`docs/DELIVERY.md`), including **the order the two halves must be deployed in** and what
  happens in the window between them. The Worker source lives in that document and nowhere
  else — it is not in the repo — so the document is the deliverable, not a note about one.
- **A6.** The stale claim in the file's own header comment (`rate-limit.ts:19-22`, "correct
  ONLY behind a trusted proxy that sets it … fine for the current deployment") is corrected in
  the same branch (§7.2).

- **A7 — the trusted identity is authenticated, not merely conventional. Added by the
  orchestrator 2026-08-12 after the track's first review, and it is a correction of A1 rather
  than an addition to it.** A1 says the caller must not be able to influence their key. As first
  built, they still could: the Cloud Run `run.app` URL is publicly reachable, no Worker sits on
  that path to delete anything, so a caller who points at it and mints a fresh `x-sa-client-ip`
  per request gets a fresh counter per request — the six-digit-code brute force DW-7 exists to
  stop, unchanged, one hostname to the left. The identity header is therefore believed **only**
  when a shared secret set by our edge matches. A test asserts that an otherwise-valid identity
  header with a missing or wrong secret is ignored and keyed to `DIRECT_CLIENT_KEY`.
  **Why this is not the batch growing:** it is what A1 already asked for, and §13.8 forbids
  deferring a security hole outright — "the fix moved the hole" is not a state this item may
  land in.
- **A8 — an unusable configuration stops the service starting; it does not fail per request.**
  A value that is not a legal HTTP header name (a pasted `NAME=value`, spaces instead of
  hyphens) makes `Headers.get` throw, which the error seam turns into `500` on **every** request
  to `/auth/*`, `/translate`, `/a` and `/webhooks/stripe` — while `/health`, which carries no
  limiter, stays green and Cloud Run keeps the revision. Validation belongs at boot, where this
  file's own rule already puts it: absent means the documented default, unparseable means
  refuse to start. The same applies to the pair — `TRUSTED_CLIENT_IP_HEADER` without
  `EDGE_SHARED_SECRET` is a boot failure, not a weaker mode (DD-40 rule 1).

- **A9 — the one wrong header name that IS decidable is refused at load. Added by the
  orchestrator 2026-08-14 from the second review, and it is A8 applied rather than a new idea.**
  An operator who types `TRUSTED_CLIENT_IP_HEADER=x-sa-edge-key` — the *secret's* header name in
  the *identity* variable — boots green today: the name is a legal token, so A8's validation
  passes. Then every request through our edge keys on the **secret's own value**, so the whole
  user base shares one counter (the loud outage DD-40 names by name), and the secret is left
  sitting in memory as a map key. DD-40 is right that a "legal but wrong" name cannot be caught
  in general — but this is the one value we know for certain it must not be, and refusing it is
  a single comparison. Deferring it is not available: it leaves every user on a broken path,
  which §13.8 forbids outright.

**Not in this item (fence):** moving throttling to the edge layer (the architectural direction
DW-7 also records), per-email/per-account semantic limits, a shared multi-instance store, IPv6
/64 aggregation, and closing the `run.app` URL itself at the ingress. Those stay `DW-7`'s open
remainder. Note the distinction A7 turns on: **making the bypass useless for defeating the
throttle is in scope; making the URL unreachable is not.**

### Item 2 — DW-147, bulk upload capacity and the wipe that follows its failure

**Today.** The global body cap is `16 * 1024` bytes (`packages/backend/src/app.ts:81`) and
exempts one exact path, `/webhooks/stripe` (`:141-143`). The client is allowed to send
`MAX_BULK_CARDS = FREE_CARD_LIMIT = 100` cards (`packages/shared/src/cards.ts:125`) and slices
to exactly that (`merge-service.ts:71-74`). A measured realistic card is ~679 bytes, so 100
cards is ~68 KB against a 16 KB cap and the real ceiling is ~24 cards. Above it the request is
rejected pre-handler, `runMerge` returns `failed`, `markMerged` is never called — and
`background.ts:793-798` awaits that failure, ignores it, and proceeds to `fetchAndCacheProfile()`
and `runSync()`, whose hydrate treats the cloud as authoritative and deletes the local cards.
The comment at `:791-792` states the invariant this breaks in so many words.

**Acceptance:**

- **B1.** A first sign-in carrying the maximum number of cards the client is allowed to send,
  each at a realistic size, succeeds: every card reaches the cloud and the deck after hydrate
  holds all of them. "Realistic" is pinned by a fixture, not by a sentence.
- **B2.** The relationship between the per-request byte cap and the maximum payload the client
  may construct is **checked by a test that fails if either side moves**. A future change to
  `FREE_CARD_LIMIT`, to `MAX_BULK_CARDS` or to the cap cannot silently re-open this hole.
- **B3.** When the bulk upload fails for any reason, the sign-in path **does not run a hydrate
  that can delete local cards**. The user keeps their cards on the device, and the merge
  retries on a later sign-in or wake-up exactly as it does today.
- **B4.** That failure is not silent to the user. What they see is Lev's call (see the
  questions section) — but the acceptance is that some visible signal exists and that the
  cards are still there.
- **B5.** The e2e fake backend (`packages/extension/e2e/fake-backend/server.mjs`) enforces the
  same body cap as the real backend, so the harness can no longer pass a payload the real
  service would reject. The existing 60-card merge test (`e2e/merge.spec.ts:92`) keeps passing
  against the capped fake.
- **B6.** A payload genuinely larger than the endpoint accepts is still rejected — the cap is
  raised or replaced deliberately, never removed. There is a test for the rejection.
- **B7.** Whatever ordering the upload uses, the server's keep-newest-on-overflow backstop
  still ends up holding the **newest** cards, not the oldest. A test pins it.
- **B8.** `POST /cards/bulk` is rate-limited. **Added by the orchestrator 2026-08-12, after the
  architecture stage, and it is not a widening of the item — it is the other half of the change
  the item already makes.** The route takes no limiter today (`createCardsRoute(service,
  requireAuth)`, unlike `/translate`, `/auth`, `/a` and the webhook), which is survivable while
  its bodies are capped at 16 KB and stops being survivable the moment DD-41 raises that to
  256 KB: the same authenticated caller then gets a 16× larger body with nothing bounding the
  rate. A change that widens an attack surface bounds it in the same change; deferring it would
  put a security item on the deferred list, which §13.8 forbids outright. **The surface map does
  not move at all:** `deps.rateLimit` already exists on `AppDeps` and `createCardsRoute` is
  called from `app.ts:163` — a file item 2 already owns — so this is `cards.ts` + `app.ts` and
  touches `index.ts` nowhere. The policy's numbers are the track's technical call; a first
  sign-in is a handful of requests, so anything that leaves a legitimate merge unthrottled at
  the chunk count DD-41 can produce is acceptable.

**Not in this item (fence):** the sync-health surface `DW-2`/`DW-60`/`DW-133` want, any change
to hydration's cloud-is-authoritative rule (DD-26), and card-level length limits.

### Item 3 — DW-44, Stripe event ordering

**Today.** `handleSubscriptionEvent` writes the mapped status unconditionally
(`subscription-service.ts:220-225` → `profiles-repository.ts:168-183`, a bare
`UPDATE … SET subscription_status = …` comparing against nothing). No `event.id` ledger exists.
Stripe does not guarantee delivery order and retries for up to three days — and our own
503-on-store-failure branch (`:241`) exists to make it retry, so the retry path is the one we
ask for.

**Acceptance:**

- **C1.** A cancellation that arrives **before** an older `active` event still wins: after both
  have been processed in either order, the stored status is the one Stripe's own current state
  says it should be. There is a test that delivers the pair in both orders and asserts the same
  final status.
- **C2.** The same event delivered twice changes nothing on the second delivery, and the second
  delivery still answers 200.
- **C3.** Two genuinely different events **carrying the same `created` second** are not
  mis-ordered by the fix. `event.created` is second-resolution, so a design that orders on it
  alone must say what it does with a tie, and the tie case has a test.
- **C4.** The three existing failure classes are unchanged: transient store failure → 503 so
  Stripe redelivers; permanent data problem → log + 200; unhandled event type → 200.
- **C5.** Whatever state the fix stores lands as a **repository migration** in
  `supabase/migrations/`, which is the source of truth (not a hand-edit of the live database),
  and the migration is safe to apply to a database that already holds rows.
- **C6.** No client route can read or write the new state. `GET /profile` /
  `GetProfileResponse` are unchanged (AC10, NFR13).

**Not in this item (fence):** DW-63's product filter on subscription events, the Customer
Portal return URL, and the statement descriptor.

## Public interface (§13.4)

Written before fan-out; the test authors work from this and never from the diff.

**Settled 2026-08-12 by the architecture stage — `DD-40` (DW-7), `DD-41` (DW-147), `DD-42`
(DW-44) in `docs/mvp/dd.md`.** Read the DD for *why*; this section is only the shapes the test
authors write against.

**Item 1 — DW-7.**

**Revised 2026-08-12 for A7 and A8** — the shapes below supersede the first version, and the
track was returned to implement them.

```ts
// packages/backend/src/config/env.ts
interface BackendConfig {
  /** DD-40. Absent ⇒ today's keying, unchanged. Lower-cased on read; blank ⇒ undefined.
   *  A8: a value that is not a legal HTTP header name THROWS at load, never per request. */
  trustedClientIpHeader: string | undefined   // from TRUSTED_CLIENT_IP_HEADER
  /** A7. The value our edge sends in the fixed header `x-sa-edge-key`.
   *  Required whenever trustedClientIpHeader is set; either alone THROWS at load. */
  edgeSharedSecret: string | undefined        // from EDGE_SHARED_SECRET
}

// packages/backend/src/http/middleware/rate-limit.ts
/** The one bucket every request that did not come through our edge shares (DD-40). */
export const DIRECT_CLIENT_KEY = 'direct'
/** Fixed name, secret value. Not configurable: the name protects nothing (DD-40). */
export const EDGE_KEY_HEADER = 'x-sa-edge-key'
export function getClientKey(
  c: Context, trusted?: { header: string; secret: string },
): string
export function createRateLimiter(
  deps?: { now?: () => number; trusted?: { header: string; secret: string } },
): RateLimiter
```

`getClientKey` semantics, exhaustively — there is no fourth branch:

| `trusted` | `x-sa-edge-key` on the request | the identity header on the request | key |
|---|---|---|---|
| `undefined` | — | — | today's: `x-forwarded-for` first hop → socket peer → `'unknown'` |
| set | matches `secret` | present, non-blank | that value, trimmed. **`x-forwarded-for` is not consulted at all** |
| set | matches `secret` | absent or blank | `DIRECT_CLIENT_KEY` |
| set | absent or wrong | anything, including a self-minted identity header | `DIRECT_CLIENT_KEY` |

The two configured-and-rejected rows are one branch, not two: **the identity header is read only
after the secret has matched.** Passing the pair as one object rather than two optional strings
is deliberate — it makes "header without secret" unrepresentable in the type, which is the same
guarantee A8 asks the loader to enforce at boot.

**Note for the test author, because A3 read literally cannot be met by a backend test —
orchestrator, 2026-08-12, raised by the item-1 dev.** A3 says a caller who sends the trusted
header themselves must not get to choose their key. A request that reaches the backend carrying
that header is **physically indistinguishable** from one our Worker stamped — same header, same
place — so there is nothing for backend code to discriminate on. The discarding is the Worker's
`headers.delete()` before its `set()` (`DELIVERY.md` §2.1.1), and DD-40 calls that deletion the
load-bearing half. **The substance of A3 is unchanged; only where it is proved moves**, and it
splits in two:

- **A3a — provable here, and it is the test to write.** With the variable set, the key comes
  from the trusted header **only**: a forged `x-forwarded-for` alongside it does not move the
  key by one character, and `x-forwarded-for` is not consulted as a preference or as a fallback.
- **A3b — not a unit test, and it is already written.** The end-to-end proof that a forged copy
  does not survive the edge is the post-deploy check in `DELIVERY.md` §2.1.1: six
  `POST /auth/password-reset` to `https://api.say-again.app` with six different forged
  `CF-Connecting-IP` values, the sixth of which must answer `429` (the policy is 5/hour). It
  goes on Lev's manual check-list at the checkpoint, and it is the reason the deploy order in
  §2.1.1 is part of the design rather than an operational note.

A test that sends the trusted header to the backend and expects it to be ignored is testing the
wrong half of the contract, and returning the track for it would be a false rejection.

**Note for the test author, because A2 read literally would contradict the third row:** A2's
"two genuinely different clients never share a counter" is a statement about the *configured,
normal* path — two requests carrying different values of the trusted header must get different
keys, and a caller who additionally forges `x-forwarded-for` must not move their key. Requests
arriving *without* the trusted header share `DIRECT_CLIENT_KEY` **by design** (DD-40) and a
test asserting otherwise is testing the wrong thing.

**Item 2 — DW-147.**

```ts
// packages/shared/src/cards.ts — the size contract, one definition site, one unit
/** Most a POST /cards/bulk body may be. Enforced by the route's own bodyLimit. */
export const MAX_BULK_BODY_BYTES = 256 * 1024
/** Most the client may put in ONE bulk request. Strictly less than the above. */
export const BULK_CHUNK_BUDGET_BYTES = 128 * 1024

// packages/extension/src/lib/sync/merge-service.ts
/** Packs newest-first cards into chunks that each serialise within `budget`.
 *  A card that alone exceeds `budget` cannot be sent: it is returned in `oversized`
 *  and never emitted in a chunk. Order within and across chunks stays newest-first. */
export function chunkCardsByBytes(
  cards: Card[], budget: number,
): { chunks: Card[][]; oversized: Card[] }

export interface MergeDeps { /* …existing… */
  setUploadPending(userId: string): Promise<void>
  clearUploadPending(userId: string): Promise<void>
}
// runMerge sends chunks SEQUENTIALLY, newest chunk first. Any chunk failing, or any
// oversized card, ⇒ { status: 'failed' } with the pending flag left set and markMerged
// not called. 'inactive' / 'already-merged' return before the upload block and are
// unchanged in every respect, including never touching the flag.

// packages/extension/src/lib/storage/merged-accounts-repository.ts
export async function isUploadPending(userId: string): Promise<boolean>
export async function setUploadPending(userId: string): Promise<void>
export async function clearUploadPending(userId: string): Promise<void>

// packages/extension/src/lib/sync/sync-engine.ts — a FOURTH hydrate guard, beside the
// three that already exist (drained outbox, DW-51 re-read, DD-29 sign-out epoch)
export interface SyncPassDeps { /* …existing… */
  isUploadPending(): Promise<boolean>
}
// The flush still runs. Only the hydrate is skipped, and the pass reports hydrated:false.
```

Server side: `POST /cards/bulk` becomes the **second exact-path opt-out** from the global
16 KB cap in `app.ts` and mounts `bodyLimit(MAX_BULK_BODY_BYTES)` in its own factory, mapping
an over-cap body to `validation_failed` (400) through the one error seam — the same shape
`/webhooks/stripe` already has. The e2e fake backend enforces both numbers, imported from
`@say-again/shared`.

**Item 3 — DW-44.**

```ts
// packages/backend/src/providers/stripe-subscriptions.ts  (new; wraps the Stripe client
// index.ts ALREADY builds — no new client, no new env var)
export interface StripeSubscriptions {
  /** Current state, read live. Throws the raw Stripe error; the service classifies it. */
  retrieve(subscriptionId: string): Promise<Stripe.Subscription>
}
export function createStripeSubscriptions(stripe: Stripe): StripeSubscriptions

// packages/backend/src/providers/stripe-events-repository.ts  (new)
export interface StripeEventsRepository {
  wasProcessed(eventId: string): Promise<boolean>
  /** Insert-on-conflict-do-nothing. Called AFTER the status write succeeds, never before. */
  markProcessed(eventId: string, eventType: string): Promise<void>
}

// packages/backend/src/providers/profiles-repository.ts — the write becomes conditional
setSubscriptionByStripeCustomerId(
  stripeCustomerId: string, status: string, syncedAt: string,
): Promise<{ matched: boolean }>
setSubscriptionByUserId(
  userId: string, status: string, stripeCustomerId: string, syncedAt: string,
): Promise<{ matched: boolean; previousCustomerId: string | null }>
// Both go through public.apply_subscription_status(...), which updates only when
// subscription_synced_at IS NULL OR subscription_synced_at < p_synced_at (strict <).
// `syncedAt` is OUR clock at the moment of the Stripe read — never event.created.

// packages/backend/src/services/subscription-service.ts
export interface SubscriptionServiceDeps { /* …existing… */
  subscriptions: StripeSubscriptions
  events: StripeEventsRepository
}
```

Migration: **one** new file, `supabase/migrations/20260812090000_stripe_event_ordering.sql`
— `profiles.subscription_synced_at`, the `stripe_processed_events` table, and
`public.apply_subscription_status(...)` (`security invoker`, `search_path = ''`, `execute`
granted to `service_role` only). Additive; safe on a populated database; applied **before**
the backend that calls it.

## Surface map (§13.5, checked against §4.1)

**One collision, and it is real: `packages/backend/src/index.ts` is needed by items 1 and 3.**
Everything else is disjoint. The two edits are single lines in different, distant parts of
`main()` — item 1 at the `createRateLimiter()` call (~line 135), item 3 at the
`createSubscriptionService()` call (~line 97), about forty lines apart — so git would merge
them without complaint. §4.1 does not have a "far enough apart" clause and this map does not
invent one: **item 1 owns the file**, and item 3 either cuts its branch after item 1 has landed
on the batch branch, or takes its `index.ts` edit as a conflict for the orchestrator to resolve
at merge. Which of the two is the orchestrator's call; the fact is recorded here so it is made
before the branches are cut and not discovered at merge.

**Orchestrator's call, 2026-08-12: item 3 SERIALIZES behind item 1.** §4.1 says overlapping
surfaces serialize with no exceptions, and "the edits are forty lines apart" is exactly the
"we'll be careful" the rule refuses. So: items 1 and 2 are cut now and run in parallel; item 3
is cut **from the batch branch after item 1 has merged into it**, which also puts item 1's
`index.ts` in item 3's base rather than in a conflict. It costs nothing on the critical path —
item 2 is by far the longest track (shared + backend + extension + e2e), and items 1 and 3 run
end to end inside its span. Concurrency stays at two, under §4.5's ceiling, with no track
needing live visual review.

*(It was not avoidable by design. `index.ts` is the composition root, and both items add a
collaborator; the only ways out were to read env in the service — which breaks the one-env-home
rule — or to hang `retrieve()` off `StripeWebhookVerifier`, which merges "verify a signature"
with "read a subscription" purely to dodge a wiring line. Both were rejected in DD-42.)*

### Item 1 — DW-7, `fix/trusted-client-ip`

| Owns | Note |
|---|---|
| `packages/backend/src/http/middleware/rate-limit.ts` | incl. A6: the stale header comment at `:19-22` |
| `packages/backend/src/http/middleware/rate-limit.test.ts` | |
| `packages/backend/src/config/env.ts` | + its test file |
| `packages/backend/src/index.ts` | **shared with item 3 — this item owns it** |
| `packages/backend/.env.example` | the name only, never a value |

**Does not touch:** `docs/DELIVERY.md` — §2.1.1 (the Worker source, the three-step deploy order
and the post-deploy check) is already written on this branch by the architecture stage, because
it is a shared rulebook (§13.2 duty 3). A5 is satisfied before fan-out; the track implements
against it and must not edit it.

### Item 2 — DW-147, `fix/bulk-upload-capacity`

| Owns | Note |
|---|---|
| `packages/shared/src/cards.ts` | + its test — the byte contract and the B2 invariant live here |
| `packages/backend/src/app.ts` | the second exact-path opt-out |
| `packages/backend/src/http/routes/cards.ts` | + `cards.test.ts` — the route's own cap, B6's rejection test |
| `packages/extension/src/lib/sync/merge-service.ts` | + its test — the chunker, sequential newest-first |
| `packages/extension/src/lib/sync/merge-api.ts` | + its test |
| `packages/extension/src/lib/sync/sync-engine.ts` | + its test — the fourth hydrate guard |
| `packages/extension/src/lib/storage/merged-accounts-repository.ts` | + its test — the upload-pending flag |
| `packages/extension/src/entrypoints/background.ts` | wiring only: pass the new deps |
| `packages/extension/src/entrypoints/content/App.vue` + `content/DashboardApp.vue` | B4: drive the existing `server-problem` footer status from the flag (`cardsFooterStatus`, `App.vue:804` / `DashboardApp.vue:181`) |
| `packages/extension/e2e/fake-backend/server.mjs` | B5: both caps, imported from `shared` |
| `packages/extension/e2e/merge.spec.ts` + new spec(s) + `e2e/COVERAGE.md` | the only item adding e2e |

**Not touched, deliberately:** `packages/extension/src/components/redesign/CardsPanel.vue` —
`FooterStatus` already has `'server-problem'` and its rendering already exists, so B4 needs no
component change. If the track finds it does, that is a finding for the checkpoint, not a
widening.

### Item 3 — DW-44, `fix/stripe-event-ordering`

| Owns | Note |
|---|---|
| `packages/backend/src/services/subscription-service.ts` | + its test |
| `packages/backend/src/providers/profiles-repository.ts` | + its test — the write goes through the RPC |
| `packages/backend/src/providers/stripe-subscriptions.ts` | **new** + test |
| `packages/backend/src/providers/stripe-events-repository.ts` | **new** + test |
| `packages/backend/src/http/routes/webhooks-stripe.integration.test.ts` | C1/C2/C3 end to end |
| `supabase/migrations/20260812090000_stripe_event_ordering.sql` | **new**, the only migration in the batch |
| `packages/backend/src/index.ts` | **shared with item 1, which owns it — see above** |

**Not touched:** `packages/backend/src/config/env.ts` (no new variable — the Stripe client
already exists), `packages/backend/src/app.ts`, `packages/backend/src/http/routes/webhooks-stripe.ts`
(the service's signature change is internal), and `webhooks-stripe.test.ts` — whose 16 KB
exemption block pairs `/webhooks/stripe` against `/translate`, not `/cards/bulk`, so item 2's
change to the exemption list does not reach it.

### Shared documents — nobody's track

`docs/mvp/dd.md`, `docs/mvp/srs.md`, `docs/mvp/urs.md`, `docs/mvp/considerations.md`,
`docs/DELIVERY.md` and this journal are written on the batch branch only (§13.2 duty 3). They
are already updated for all three decisions. A track that finds one of them wrong records it as
a finding; it does not edit it.

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `fix/trusted-client-ip` (item 1) | 2026-08-12 — implementation | — | Implementation `1506cf6` (4 files, no existing test touched); tests `d168df1` (30 tests, written from the acceptance, committed before their first run, **all green first try**). Suite 592/31 from a 562/29 baseline. |
| `fix/trusted-client-ip` (item 1) | 2026-08-12 — review | **RETURNED 2026-08-12** | Two findings, both fixable on the branch. (1) A value that is not a legal HTTP header name makes `Headers.get` throw → `500` on every throttled route while `/health` stays green — now **A8**. (2) The code comment claims the `run.app` bypass is "throttled as one caller"; it is not — a bypassing caller who sends the identity header themselves is not throttled at all, and the test whose name asserts that claim does not measure it. That is the defect **A7** now closes. Sent back with the revised public interface above. |
| `fix/trusted-client-ip` (item 1) | 2026-08-14 — A7/A8 + blind tests | **RETURNED 2026-08-14 (second time)** | Substance accepted: A1, A2, A3a, A4, A7, A8 all verified, and the reviewer measured rather than trusted — disabling A7's authentication turned 11 tests red, disabling the whole `trusted` branch turned 32 of 41 red. Two small things home. (1) **A new false claim in the very comment that got this track returned the first time**: "tolerable only because nothing publicly reachable runs that way" — untrue, since `DELIVERY.md` §2.1.1 step 1 deploys production with both variables unset and leaves it that way until two manual steps are done. (2) **A test guarding the headline claim passes on unfixed code**: with no socket in unit tests every request keys to `'unknown'`, so its 429 arrives by accident — the same trap the test author had found and fixed in the sibling file. Plus one addition of mine, below. |
| `fix/stripe-event-ordering` (item 3) | 2026-08-14 — implementation | — | `7cf739d`. Both arms re-read live — including the **checkout** arm, which is what closes the cancel-outruns-purchase window no timestamp can. One migration, `20260812090000_stripe_event_ordering.sql`. Suite 636/34. Tests being written blind on `chore/tests-stripe-ordering`. |
| `fix/stripe-event-ordering` (item 3) | 2026-08-14 — 70 blind tests merged | — | 53 red before the implementation. Seven survived the merge; I adjudicated six as test-side and sent one home. **The one that was real:** the journal recorded every event it *finished with*, including the fifteen paths that write nothing — so a classification of "permanent data problem" that ever proved wrong (a Stripe 404 on a subscription created moments ago) would have closed the last door on a purchase already paid for. The track did not special-case it: the rule is now *the journal records that a status write landed*, both handlers return a boolean, and the 503 paths are pinned by a test rather than being correct by accident. Everything merged: **39 files, 711 passed, zero failures.** Under review. |
| `fix/stripe-event-ordering` (item 3) | 2026-08-14 — review | **RETURNED and fixed 2026-08-14** | The reviewer found a money bug that neither the implementer nor I saw, and it hid behind one false sentence. The code journalled a delivery whose write was **dropped by the monotonic guard**, justified as *"a redelivery would lose the same comparison"* — untrue here, because the stamp is our own clock at read time, so a redelivery reads afresh, gets a fresher stamp and **wins**. Journalling it threw that away. What it costs: a returning customer buys again (Payment Links mint a NEW Stripe customer id), the write loses a same-millisecond race, and **neither the status nor the new customer id lands** — the linkage is inside the same conditional UPDATE. From then on they are invisible as a payer: they cancel and we never learn, their card fails and we never learn. The same value also drove a false *"reconcile in the Stripe dashboard"* alarm for a replacement that never happened. Fixed by returning `applied` from the SQL function (`get diagnostics … row_count`), journalling only on it, and gating the warning on it. **713 passed / 39 files.** |
| whole batch | 2026-08-14 — **integration review** (§13.9) | **RETURNED, all four findings fixed** | The only stage that sees between items, and it earned its place. **(1) Blocking, and mine:** the register pass had not been done — twelve deferred items existed only in this journal, which close-out deletes, and `DD-40` was heading into `main` asserting that IPv6 debt "is recorded" when it was not, while `deferred-work.md` still described DW-7/147/44 as open and still carried the exact false sentence about `X-Forwarded-For` that item 1 was returned twice to remove from the code. **(2) Security, item 1:** A9 refused one wrong header name and the reviewer found the one that matters — an operator who types `x-forwarded-for` into a field called "trusted client IP header" boots green, the secret matches because our own Worker stamps it, and `rate-limit.ts:166` then makes the caller's own whole `X-Forwarded-For` string the counter key. **DW-7 fully reopened, silently, on a deployment that looks correctly configured.** Widened to a closed set of six caller-writable names. **(3) Mine:** `DELIVERY.md`'s rollback said "clear both variables" without saying that clearing one produces a revision that will not boot — Cloud Run then keeps serving the *broken* old revision, so the rollback looks like it did not work. **(4) Item 2:** a comment promising retry headroom the worst case does not have. |
| `fix/trusted-client-ip` (item 1) | 2026-08-14 — A9 widening | — | And it found a defect **in text I had approved**: the A9 message told the operator to set `x-say-again-client-ip`, a header the Worker has never stamped. Somebody following it mid-incident would have moved from one legal-but-wrong value to another and landed back in the silent state the message exists to prevent. Now `x-sa-client-ip`, with a test asserting the message contains it. Re-merged; batch suites **738/40 backend, 1666/109 extension**, typecheck clean. |
| batch branch (mine, not a track) | 2026-08-17 | — | **DW-44 proved end to end against real Stripe in test mode**, at Lev's suggestion — I had said it needed production, and that was wrong: the Stripe CLI is installed and the dev backend holds test-mode keys. Sequence, with the stand running and `stripe listen` forwarding into it: a test subscription was created and linked to a dev profile; `customer.subscription.updated` (active) → profile `active`, stamped, journalled; cancellation → `canceled`; then **the stale `active` event was resent after the cancellation** — and the profile stayed **`canceled`**, with the stamp advancing, i.e. the event was *processed* rather than skipped. Before the fix that third step wrote `active` and the person kept Pro for free. The duplicate guard also showed itself: the first resend was skipped as already-journalled, and the journal row had to be removed to exercise the re-read rather than the journal. Dev state restored afterwards: linkage cleared, profile back to `free`, journal emptied. **The migration is now applied to the dev project** (it was not before), which is what made any of this possible. |
| batch branch (mine, not a track) | — | — | **The migration SQL has been executed twice, and the second time behaviourally** (orchestrator, 2026-08-14). After the fix changed the function's shape I re-ran it on the **dev** project inside `begin … rollback`, and this time proved the behaviour rather than the syntax: a fresh stamp applied (`matched:true, applied:true`), then a **stale** stamp for the same profile was attempted — and the stored row still read `cus_probe_A` / `active`, i.e. the stale write did not land. That is the guard DW-44 exists for, demonstrated against real Postgres. Catalogue checked afterwards: column, table, function and probe rows all 0. Worth recording that **the blind acceptance suite stayed green against the reintroduced defect** — it needs a same-millisecond race to fire, so the tests could not have caught it; the review did. |
| batch branch (mine, not a track) | — | — | **The migration SQL has now been executed** (orchestrator, 2026-08-14). The track reported it as never having run anywhere — the permission classifier blocked its attempt and it correctly did not work around that — which left a `plpgsql` body reviewed by eye alone, where a name-resolution or syntax error surfaces only at `supabase db push`. Run against the **dev** project inside `begin … rollback`: all three objects created and the function body accepted. Verified afterwards that nothing was left behind — the column, the table and the function all report a count of 0 in the catalogue. So the SQL is proven to parse and execute, and the file's own "NOT applied to any project" status is still true. | Two of the review's findings were **not the track's** and were fixed here (§13.2 duty 3): the Worker source in `DELIVERY.md` §2.1.1 used `new Request(url, { ...request, headers })`, which copies **nothing** — verified on Node 24, `Object.keys({...request})` is `[]` — so every `POST` would have reached Cloud Run as a bodiless `GET` at deploy step 2, taking down sign-in, sign-up, translation, card saves and the Stripe webhook while `/health` stayed green. And the post-deploy check could not tell success from the outage DD-40 itself names, because both answer `429`; it now takes two observations. |
| `fix/bulk-upload-capacity` (item 2) | 2026-08-12 — implementation | — | In flight. |
| `fix/stripe-event-ordering` (item 3) | not yet cut | — | Serialized behind item 1 (`index.ts`). Still waiting: item 1 has not merged into the batch, so its `index.ts` edit is not yet in item 3's base. |

### Interruption and resume — 2026-08-12 → 2026-08-14

**The batch was frozen for two days** while a production defect took priority (the subtitle
strip going blank, `batch/subtitle-strip-blanks`, released as **1.2.2** and confirmed fixed).
A session restart killed two agents mid-run. State on resume, established by inspection rather
than assumption:

- **Item 1 lost nothing and gained nothing.** The returned-work agent merged the batch branch
  and was killed before writing a line, so `1506cf6` (implementation) and `d168df1` (30 tests,
  green) stand exactly as reviewed. A7 and A8 are unstarted and have been re-commissioned.
- **Item 2 was much further along than feared.** The dev agent had already committed the whole
  implementation (`ea7e37f` — the byte-bounded upload and the hydrate guard) and was killed
  while editing `e2e/COVERAGE.md`. That edit was complete and coherent; the orchestrator
  reviewed it and committed it as `3aabd34` rather than discarding work.
- `main` moved during the freeze (the 1.2.2 release), and has been forward-merged down the
  chain — `main` → batch → both tracks (§13.10 rule 4).

**Three stages now run in parallel**, and their surfaces are disjoint: item 1's A7/A8
implementation, item 2's unit tests (own branch `chore/tests-bulk-capacity`, author cannot see
the implementation), and item 2's e2e work (`e2e/` only, on the track branch).

### Item 2's unit tests, written blind — the result

**45 red before the implementation, all green after.** Written on `chore/tests-bulk-capacity`
by an author who never opened the fix, committed before their first run, with no second commit.
Measured with the implementation merged in: backend **573/30**, shared **46/3**, extension
**1623/108 (32 skipped)**, **zero failures**. Two of the red ones were the defect itself rather
than a proxy for it: `POST /cards/bulk` refusing 100 realistic cards (~68 KB) with `400` against
the 16 KB global cap, and `applyHydration` being called with the cloud's list **after a failed
upload** — which is the deletion of the user's cards, observed rather than argued.

### Three questions the test author raised, settled here (orchestrator, 2026-08-14)

The test author is not allowed to invent the answers, and was right to stop and hand them back
rather than guess and pin the guess.

1. **B4's visible signal has moved to `e2e-author`, not dropped.** The footer state lives in two
   `.vue` components driven by watching the persisted flag; vitest runs in `node` with no DOM in
   this package, so a unit test there could only be a guess about the wiring. The harness is its
   honest home — the spec asserts the `server-problem` footer **and** that the cards are still on
   the device, since a signal over an emptied deck would be worse than silence. Reassigned by
   message while that agent was still running.
2. **After a chunk fails, the remaining chunks are NOT sent.** The acceptance was silent and both
   behaviours are safe, because a re-run is idempotent — so this is a technical choice and it is
   made here rather than left to drift: stop at the first failure. Continuing spends the B8 rate
   budget on requests that will almost certainly fail the same way (an over-cap chunk is a
   deterministic `400`, not a blip), and it makes the number of requests a first sign-in costs
   depend on how far down the list the failure happened. **No test pins this** — deliberately, so
   it is not frozen before anyone has a reason to care; it is recorded so the next reader knows it
   was chosen.
3. **A settings-merge failure does not re-arm the upload flag.** The cards are already in the
   cloud at that point, so holding hydration hostage to a settings problem would cut the person
   off from their other device for no benefit. The test author read the interface this way, the
   implementation agrees, and the reading is now the ruling.

One more thing the test author flagged for the reviewer rather than for me: nothing checks that
the B8 limiter was attached to `POST /cards/bulk` **only**. Hung on the whole `/cards` router it
would throttle ordinary single-card saves with the bulk policy's numbers, which no test would
catch and every user would feel.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| **DW-147 / B4 — what does the user actually see when their cards did not reach the cloud?** The extension has no `notifications` permission, and asking for one on a published listing is a store-review event. The cheapest honest signal is the cards-panel footer state that already exists for "server problem" (UX-DR-09). | **Reuse the existing `server-problem` footer state and its existing wording — no new string, no new permission.** The consequence, stated so it is a choice and not an oversight: the signal appears the next time a YouTube page with the sidebar is open, not at the instant of failure — someone who signs in on the auth tab and closes the browser sees nothing until then. The alternatives, if Lev wants one: (a) a dedicated footer wording, e.g. "Cards not synced yet" — one new string, no permission; (b) the player banner as well as the footer — more visible, noisier over the video; (c) a Chrome notification — instant, and costs a new permission on the listing. |
| **DW-147 — the numbers.** `MAX_BULK_BODY_BYTES = 256 KB` (what `POST /cards/bulk` accepts) and `BULK_CHUNK_BUDGET_BYTES = 128 KB` (what one request may carry) are not user-visible on their own, but they decide how many round trips a first sign-in costs and how big a payload we will hold in memory. | **256 KB / 128 KB.** 256 KB is ~4× a realistic 100-card payload (~68 KB measured) and ¼ of the webhook's existing 1 MB bound; 128 KB means a normal first sign-in of up to 100 realistic cards is still **one request**, exactly as today. Chunking only engages for atypically large cards. |
| **DW-44 — every subscription event now costs a live read from Stripe.** That makes Stripe's availability a dependency of processing an event Stripe itself sent, and it is a decision about money-adjacent behaviour rather than a purely technical one. | **Take the read.** It is what Stripe's own webhook documentation recommends for out-of-order delivery, it is the only option that closes the case where a cancellation outruns the purchase (no timestamp comparison can — that event matches no row yet), and the failure is already handled: a Stripe outage returns 503 and Stripe redelivers for up to three days. Volume is a handful of calls a day. |
| **DW-7 — the deploy now needs a second secret, and rotating it costs a short window.** `EDGE_SHARED_SECRET` is what stops someone reaching the Cloud Run URL directly and minting their own client identity; it is generated once (`openssl rand -hex 32`) and pasted into two places, the Cloudflare Worker and the Cloud Run service. | **Take it.** Without it the fix moves the hole from one header to another instead of closing it, and §13.8 does not allow shipping that. The cost is one more value in the deploy: it must be set in the same revision as the header variable (the service refuses to start with one and not the other, deliberately), and rotating it later is a window in which everyone shares one counter, because the backend holds one secret rather than a list. Accepting two values during an overlap is the change to make if rotation ever becomes routine; it is not built now. |
| **DW-7 — the "configured but absent" bucket is a deliberate self-inflicted outage risk.** If the Cloudflare Worker ever stops setting the header, every real user collapses into one counter and sign-in dies for everybody at ten attempts per fifteen minutes. | **Accept it, and make it reversible in one Cloud Run revision** by keeping the switch in configuration rather than code (`DELIVERY.md` §2.1.1 has the three-step deploy order, the forbidden order, and the rollback). The alternative — answering `403` to any request without the header — closes the `run.app` bypass outright but turns the same misconfiguration into an *immediate total* outage, and puts an ingress policy in a second middleware beside the limiter. If Lev would rather close the bypass, the right place is Cloud Run ingress, not the app. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

Register entries are written in ONE pass on this branch before the checkpoint, not as they are
found — `deferred-work.md`'s index is generated (`node scripts/registers.mjs --write`) and eight
separate rewrites of it would be eight merge surfaces for nothing. Until that pass runs, this
table is the record, and nothing here may be lost.

| Item | Why it was deferred |
|---|---|
| **On the checkout arm the Stripe customer linkage is only stored when a status is written too.** If the live subscription maps to a status outside our table, the handler writes nothing at all — including the linkage — so somebody who paid becomes permanently invisible as a payer: every later `customer.subscription.*` carries a customer id no profile holds, and their cancellation, dunning and card failures all pass unseen. | Only reachable if **Stripe adds a subscription status we do not know**: the arm is entered solely with `payment_status` `paid`/`no_payment_required`, which means Stripe has already moved the subscription past `incomplete`. So it needs a change at Stripe's end, not a bug at ours, and fixing it properly means separating "store the linkage" from "write the status" — a restructuring of that handler, not a line. **The one-word half was taken now:** that log line is `error` rather than `warn`, so the only signal of a permanently lost payer no longer sits in the same heap as routine "the session was not subscription-mode" notes. Raised by the item-3 review. |
| **DD-42's residual window — a cancellation landing between the checkout handler's Stripe read and its write.** The handler reads Stripe and sees `active`; the person cancels; `.deleted` is processed, finds no profile yet and is dropped as drift; then the checkout's write stores `active`. They are `active` having cancelled, permanently, because the `.deleted` was answered `200` and Stripe will not resend it. | One database round trip wide, and it needs a cancellation inside that window — narrow rather than impossible. **DD-42 has been corrected on the batch branch:** it said re-reading "closes it directly", which was an overstatement, and a design document asserting a hole is closed is worse than one that names it. Closing it means the checkout arm reconciling against Stripe once more after its write, or a periodic reconciliation sweep; both are larger than this item and neither belongs in a batch about ordering. |
| **The e2e suite's flake rate is one to two orders of magnitude worse than its own documentation claims.** Two full runs of the same commit: **26 failures, then 42**, overlapping by only 11. Every one is a `selectCaption` timeout, never a backend refusal, and tests that fail in a full run pass in 2.6 s alone. | `DW-73` records this suite failing *one* test per run. At 26–42 it is not annoying, it is unusable as a gate — nobody can tell a regression from noise. **Not caused by this batch:** item 2's nine new specs passed in both full runs, two targeted runs and three probe runs, nine for nine. The measurement was taken while ~83 node processes belonging to **other projects on this machine** were running, so a clean baseline needs a quiet machine — and until one exists, no e2e number from this machine should be quoted as evidence, including at this batch's checkpoint. |
| **The card-limit atomicity probe and the translate-budget probe both need a real database and a quiet machine.** They are batch-branch duties (§13.2) and are still outstanding. | Not deferred — **scheduled**. Recorded here so that if this batch is interrupted again the obligation is visible: DW-147 touches the limit-enforcement path, which is exactly the trigger `packages/backend/README.md` names for the card-limit probe. |

| Item | Why it was deferred |
|---|---|
| **IPv6 /64 aggregation for the throttle.** A caller with a routed /64 has 2^64 addresses and defeats per-address throttling **without forging anything** — DD-40 closes the forgery hole and explicitly does not close this one. | Outside item 1's fence, and genuinely in tension with its own acceptance: aggregating to /64 makes two genuinely different clients in one prefix share a counter, which A2 forbids. **Note this is not merely deferred — DD-40 already asserts in writing that it "is recorded as separate debt".** That sentence is false until the register pass runs, so the pass is not optional. Raised by the item-1 dev. |
| **Eight findings from the architecture stage**, worst first: `POST /cards/bulk` had no rate limiter (**withdrawn from this list — it became acceptance B8 and is being fixed**); migration `20260801093000_cards_within_limit_fns.sql` says in its own header it is "believed not applied to prod (unverified)"; `CardSchema` has no length limit on `phrase_text`/`video_title`/`video_url`, so one oversized card can never sync (DD-41 handles it losslessly but the account stops syncing down); `stripe_processed_events` has no pruning; `MAX_BODY_BYTES`/`MAX_DRAIN_BODY_BYTES` should move to `shared/` now that the home DD-38 asked for exists; `parseErrorCode` collapses every unrecognised error envelope to `'internal'`, so the client can never tell the user why an upload failed; the `already-merged` wake-up path still hydrates without re-uploading. | All outside the three items' fences (§13.8: discovery outside the fence is deferrable). None leaves a user on a broken path that this batch is not already fixing, and none is a security or money hole left open — B8 was the one that was, and it was pulled INTO the batch rather than deferred. |
