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

**Not in this item (fence):** moving throttling to the edge layer (the architectural direction
DW-7 also records), per-email/per-account semantic limits, and a shared multi-instance store.
Those stay `DW-7`'s open remainder.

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

**Pending the architecture stage.** DW-7's trusted-header contract, DW-147's cap strategy and
DW-44's ordering mechanism are design decisions with more than one defensible answer; the
`architect` agent settles them on this branch and writes the `DD-xx`. The exact signatures land
here the moment it reports, before any track is cut.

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
