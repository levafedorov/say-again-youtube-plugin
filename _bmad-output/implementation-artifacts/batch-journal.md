# Batch journal — batch/translate-cost-and-hydration

**Opened:** 2026-08-09
**In it:** DW-99 (чужой сайт может заставить нас платить Google за переводы), DW-52 (повторный проход переводов платит вендору дважды), DW-51 (карточка, сохранённая во время синхронизации, пропадает на минуту)

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

Lev's message in session, 2026-08-09: the three debts discussed immediately before the batch
was cut, scope confirmed by him (all three; DW-99 with **both** of its steps).
`prod-reports/` contributed nothing to this batch. No user complaints in intake.

**Measured before acceptance was written** (prod `translations` table, 2026-08-09): 42 cached
phrases ever, **890 characters total** since 2026-07-28, 596 of them in the last 7 days —
about **74 characters a day**. Cache rows count vendor MISSES, so this is a close proxy for
what we are actually billed for. Google's free allowance is 500 000 characters/month
(≈16 100/day). This number is what the item-A budget is sized against.

## Items and acceptance

Acceptance was written before any distribution (§13.4) and fixes the public interface, not the
implementation. `AC-A1.x` etc. are batch-local labels; they are not project identifiers and die
with this journal.

### Item A — DW-99: an unauthenticated `/translate` lets any web page spend our vendor money

Two parts, one track (both live in the backend translate path; splitting them would give two
tracks the same files).

**A1 — reject a body that is not declared JSON.**

- **AC-A1.1** `POST /translate` with `Content-Type: text/plain` and a syntactically valid JSON
  body answers **400 `validation_failed`** and the translation vendor is **never called**.
- **AC-A1.2** `Content-Type: application/json` is accepted. So are parameters and casing:
  `application/json; charset=utf-8` and `APPLICATION/JSON` are accepted.
- **AC-A1.3** A request with **no** `Content-Type` header answers 400 `validation_failed`,
  vendor never called.
- **AC-A1.4** The rejection message is the safe, field-level style already used on this route
  (no stack, no SDK text): `Content type must be application/json.`
- **AC-A1.5** The extension's own client is unaffected: `requestTranslation` already sends
  `application/json` (`packages/extension/src/lib/translation/request-translation.ts:36`), and
  a real capture still returns a translation end to end.
- **Public interface:** unchanged. `createTranslateRoute(service, rateLimit?)` keeps its
  signature; no new error code (`ErrorCode` in `@say-again/shared` is not extended); the gate
  runs after the existing rate-limit middleware and before the body is parsed.

**A2 — a daily character budget on our side.**

- **AC-A2.1** Characters are counted **only when the vendor is actually called**. A cache hit
  costs nothing against the budget.
- **AC-A2.2** When a request would take the day's total past the budget, the vendor is **not**
  called and the route answers with the **existing** `translation_unavailable` code and its
  existing status — no new code, no new status.
- **AC-A2.3** Because of AC-A2.2 the user-visible behaviour is the one that already shipped
  and is already covered by tests (FR15, AC-59): the card **still saves**, with
  `translation_status = 'pending'`, and the translation is filled in by a later retry pass.
  Nothing on screen is new. Proved end to end against the e2e harness, not only by unit test.
- **AC-A2.4** The count is **durable and shared**: it survives a process restart and a cold
  start, and two instances counting at once do not each get their own budget. (Cloud Run scales
  to zero — an in-memory counter would reset before it ever bound anything, which would make
  the whole item decorative. This is the load-bearing criterion of A2.)
- **AC-A2.5** The count is **atomic**: N concurrent requests at the edge of the budget consume
  the budget once each, never overshoot it. Proved by a negative control — a concurrent run
  that fails against the pre-fix code and passes after — the way DD-28 proved the card limit.
- **AC-A2.6** The budget resets on a **UTC** day boundary.
- **AC-A2.7** The budget is configured by env (`TRANSLATE_DAILY_CHAR_BUDGET`), with a default
  in code, and the default is documented where the other backend env vars are documented.
- **AC-A2.8** When the budget blocks a call, the server logs it once per day at minimum
  (enough to tell "we are growing" from "we are being abused"). No user text, no card content.
- **Public interface — fixed by the architecture stage, `DD-36` in `docs/mvp/dd.md`** (plus
  `NFR21` in `srs.md`; `T-17`/`T-30` amended in `considerations.md`; the env row added to
  `DELIVERY.md` §3). Summary, which is what both the implementer and the test author work from:
  new seam `packages/backend/src/providers/translation-budget.ts` —
  `TranslationBudget.reserve(characters): Promise<{ granted, day, used, budget }>`, throwing on
  a store failure, built by `createSupabaseTranslationBudget(client, budget)` over the rpc
  `reserve_translation_budget(p_characters, p_budget)`. `TranslationServiceDeps` gains a
  **required** `budget`; `translate()` keeps its signature; the ORDER is the contract — cache
  hit returns with the budget untouched, then `reserve`, then the vendor. A refusal, and a
  `reserve` that throws, both **fail closed** into the existing `translationUnavailable()`, so
  the wire answer is byte-identical to a vendor failure (503, code `translation_unavailable`)
  and `ErrorCode` is not extended. Config `TRANSLATE_DAILY_CHAR_BUDGET`, default `20000` in
  `env.ts`, `0` meaning "never call the vendor" (a kill switch). Migration
  `supabase/migrations/20260809090000_translate_daily_budget.sql` — table `translation_usage`,
  one-statement `insert … on conflict … do update … where` reservation, no advisory lock (DD-36
  argues why this differs from DD-28). Probe
  `packages/backend/scripts/verify-translate-budget-atomicity.mts`, negative control first.
  The route's own signature does not change.
- **Budget value:** `20000` characters/day. Basis: ~270× the measured live usage above, and a
  worst case of 600 000 characters/month against a 500 000 free allowance — i.e. about **$2**
  of overage a month if the cap is burned in full every single day, which is the point of a cap.
  Named to Lev at the checkpoint (he delegated the number, see Questions).

### Item B — DW-52: the translation retry pass has no in-flight latch, so we pay the vendor twice

- **AC-B.1** Two triggers arriving together (the alarm firing while the cards watcher fires on
  the pass's own write) produce **one** pass. For one pending card the backend receives
  **exactly one** `POST /translate`.
- **AC-B.2** A card that becomes pending **while** a pass is running is still picked up
  promptly — by exactly one trailing pass — not left to wait for the next alarm. N triggers
  during one pass cost exactly one extra pass, not N (the trailing-coalesce shape `runSync`
  already uses, `background.ts:186-195`).
- **AC-B.3** Retry bookkeeping (`attempts` / `nextAttemptAt`) is written by one pass at a time:
  no pass overwrites another's counters.
- **AC-B.4** The manual **Retry** button still works and still answers truthfully. If a pass is
  already running when `translate/retry` arrives, the card is still attempted (on the trailing
  pass) and the response means *accepted*, not *finished*; the sidebar must not be left showing
  a permanently stuck "Translating…" because the response arrived early.
- **AC-B.5** Alarm bookkeeping is unchanged: when nothing is left pending the retry alarm is
  cleared; while something is pending it stays armed.
- **Public interface:** the latch is **not** written inline in `background.ts` — nothing in that
  entrypoint is reachable by a test (its own comment says so, `:620-622`). It is a seam in
  `packages/extension/src/lib/`, in the shape of `lib/install/activate-once.ts`:
  `createSingleFlight({ run: () => Promise<void> }): { trigger(): Promise<void> }`, with the
  trailing-coalesce semantics of AC-B.2, unit-tested on its own. `runPass()` in `background.ts`
  keeps its signature; every existing caller keeps calling the same thing.
- **Out of the fence:** `runSync`'s own bespoke latch is **not** converted to the new seam in
  this item (see Deferred).

### Item C — DW-51: a card saved during an in-flight hydration vanishes for up to a minute

- **AC-C.1** A `create` enqueued **while `listCards` is in flight** survives the pass: the card
  is not removed from the local list, and the user never sees it disappear.
- **AC-C.2** Same for the mirror case: a `delete` enqueued during the fetch does not make the
  deleted card flicker back.
- **AC-C.3** The mechanism is the outbox re-read: immediately before `applyHydration` the
  outbox is read **again**; if it is non-empty the pass **skips hydration** and returns
  `hydrated: false`. The next pass flushes up first and then hydrates normally.
- **AC-C.4** The skipped hydration is followed promptly by a real one — the user does not wait
  a minute for their card to reach the cloud and back.
- **AC-C.5** Nothing already load-bearing in this function regresses, each proved by its own
  test: the DW-49 sign-out epoch re-check still runs and still drops a late write; the
  align-on-403 case (a `limit_reached` create dropped, outbox therefore empty) still hydrates;
  the `failedCount === 0` gate still applies.
- **Public interface:** `SyncPassDeps` and `SyncPassResult` are **unchanged** — `getOutbox` is
  already injected, so the re-read needs no new dependency and no wiring change in
  `background.ts`. This is what keeps items B and C on disjoint surfaces.

## Surfaces (§13.6 disjointness)

| Track | Owns | Must not touch |
|---|---|---|
| A | `packages/backend/**` (translate route, service, provider seam, migration, backend docs it alone invalidates) | anything under `packages/extension/` |
| B | `packages/extension/src/entrypoints/background.ts` (translation-pass area only) + the new seam `lib/single-flight.ts` + **`lib/translation/retry-pending.ts`** (widened 2026-08-09 — AC-B.4 cannot be met from the entrypoint alone; no other track owns the file, so disjointness holds, and the reviewer must see it as a widening) | `lib/sync/sync-engine.ts`, backend |
| C | `packages/extension/src/lib/sync/sync-engine.ts` + its tests | `background.ts`, backend |

Shared documents (`dd.md`, `srs.md`, `urs.md`, maps) are the batch branch's, not any track's
(§13.2 duty 3).

## Integration state — everything below was run ON THE BATCH BRANCH, after all merges

| What | Result |
|---|---|
| Backend unit suite | **542 passed / 27 files** |
| Extension unit suite | **1489 passed, 26 skipped / 98 files** |
| Typecheck, both packages | clean |
| e2e suite (run in 3 shards; a single run outlives the harness's background limit) | **250 passed, 0 failed** (85 + 84 + 81) |
| Live YouTube — `capture` | **2 passed** on the second attempt; the first returned one INCONCLUSIVE (playback never started), which is the harness's documented third outcome, not a failure |
| Live YouTube — `deck-jump` | **2 passed**, including landing on the saved moment after waiting out a real ad |
| Translation-budget atomicity probe (dev database) | **32 passed**, negative control genuinely losing the race |
| `node scripts/journal-local-ids.mjs` | exit 0 — no journal-local id survives outside the journal |
| `node scripts/batches.mjs check` | ok (1 open) |

Merged into the batch in this order: `fix/translate-cost-guard`, `fix/translation-pass-single-flight`,
`fix/hydration-outbox-recheck`, then `fix/translate-cost-guard` again (the id cleanup sent home
after review), then `fix/hydration-chase-e2e` (the cross-track seam, cut off the batch per §13.9).
No conflicts at any merge — the surface fences held.

Shared documents corrected on the batch branch across five commits: `deferred-work.md`
(DW-51/52/99 retired to Resolved, DW-56 widened, DW-126…131 added), `dd.md` (DD-29's adjacent
windows), `known-issues.md`, `docs/README.md`, `epics.md`, `DELIVERY.md` (§3 env row, the status
block, and §9 step 8's RPC list — which named three functions while the backend calls five).

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| — (architecture) | 2026-08-09 — `architect`, item A2 design → `DD-xx` in `dd.md` + the public interface for track A | | |
| B `fix/translation-pass-single-flight` | 2026-08-09 — `story-dev` (implementation) and `test-author` (tests, in parallel and blind) | | |
| C `fix/hydration-outbox-recheck` | 2026-08-09 — `story-dev` (implementation) and `test-author` (tests, in parallel and blind) | | |
| A `fix/translate-cost-guard` | 2026-08-09 — `story-dev` (implementation) and `test-author` (tests, in parallel and blind), after the architecture stage fixed its interface | | |

### FINDING — CLOSED IN TRACK B, 2026-08-09, commit `47f9032`. Kept as the record of how.

Closed by track B's own implementer before the orchestrator sent it back: `runRetryPass` now
**re-reads the bookkeeping at write time and lays only its own edits on top** — entries for the
cards it actually attempted, removals for the ones that succeeded — with the AC-10 pruning
applied to that fresh read so the map still cannot grow, and `pendingRemaining` read off the
merged map so a card reset mid-pass keeps the alarm armed. Exactly the cure named below, in
`lib/translation/retry-pending.ts`. The extension suite is green, 1464 passed / 0 failed,
including the blind author's failing test.

Worth keeping for the retrospective: the implementer first solved it inside `background.ts`
with an in-memory replay queue, and it was the **blind test author's** model — `pressRetry` =
clear the map, then trigger, which is what the real handler does — that proved no arrangement of
the entrypoint alone could save it. The separation earned its keep on its first outing.

### FINDING (original text) — track B's fix breaks the manual Retry button (AC-B.4).

Found by track B's **test author**, blind, and measured rather than argued — which is the whole
reason §13.6 keeps the two agents apart.

**What the user does.** A card whose translation failed six times in a row is parked forever on
"Translating…"; the Retry button in the panel is its ONLY way out, because the alarm no longer
wakes it. The user presses Retry. The button answers "accepted" and **nothing happens**. Press
again and it sometimes works — the difference being only whether a background pass happened to
be running at that moment (one runs every minute, and after every phrase saved).

**Cause.** `runRetryPass` reads the WHOLE retry-bookkeeping table at the start
(`lib/translation/retry-pending.ts:53`) and writes the WHOLE table back at the end
(`setRetryState(nextState)`). The Retry handler clears that card's entry while the pass is in
flight, and the pass's stale snapshot writes it straight back. Measured directly: right after
the press the table is `{}`; once the running pass finishes it is
`{"stuck":{"attempts":6,"nextAttemptAt":…}}`. The trailing pass then reads the resurrected
entry, sees "attempts exhausted", and skips the card. Worse, such a card is not counted in
`pendingRemaining`, so the alarm is cleared too and nothing is left to wake it at all.

**This is a regression the fix itself introduces.** Before it, the button's pass ran in parallel
and got its request out. Serialising the passes fixes the double-billing and closes the only
door a stuck card had. It is in the acceptance criteria (AC-B.4) and it leaves a user on a
broken path, so it is **not deferrable** (§13.8).

**Same disease as DW-51, different table** — read once at the start, write the whole thing back
at the end. Preferred cure, and the one that matches what track C is doing: re-read the state
immediately before `setRetryState` and merge per card — the pass's outcome wins for cards it
acted on this pass, the fresh value wins for cards it skipped, so a Retry that landed mid-pass
survives. This widens track B's fence by exactly one file, `lib/translation/retry-pending.ts`.
That is not the item growing (§7): it is the item's own acceptance criterion being met.

### AC-A2.5 is PROVED — the atomicity probe ran against the dev database, 26/26

The load-bearing evidence, because a mock can only show that a method was called:

```
Negative control (the naive read-then-write shape):
  10 of 10 granted against a budget of 1000 → 1900 characters actually sent to the vendor
  stored counter 1000 vs 1900 granted — the lost update, reproduced
Real path, 10 simultaneous reservations of 1000 with 1000 left of 20000:
  granted=1 refused=9, counter afterwards exactly 20000
```

Also proved by the probe: a refusal writes nothing at all (not even `updated_at`); a request
larger than the whole budget is refused on an empty day and creates no row — that early check is
**load-bearing, not defensive**, because with no row there is no conflict and `DO UPDATE … WHERE`
never runs, so the bare statement would have granted it; budget `0` refuses everything; the day
comes from the database; two independently-built budget objects share one counter.

Applied to **dev** with `execute_sql` rather than `apply_migration`, deliberately: migration 010
set that precedent so `supabase/migrations/` stays the source of truth and `supabase db push`
still sees the file as unseen. Production untouched. The migration header records this.

### Open at the integration stage — two things the tracks cannot close themselves

1. **AC-C.4 has no owner and no coverage — CONFIRMED by track C's review, and it is NOT deferrable.**
   It is written into the acceptance criteria, and §13.8 forbids deferring anything that is.
   **Decision: an `e2e-author` spec on the batch branch, after tracks B and C are both merged** —
   the fake backend delays `GET /cards`, the test saves a card into that window, and asserts both
   that the card never disappears from the screen AND that the second `GET /cards` goes out within
   seconds rather than at the next minute alarm. It must be e2e rather than a unit test because the
   trailing chase lives in `background.ts`, which no unit test can reach — and it must outlive
   track B's edits to that very file. Track C proved the *second half*
   — the next pass uploads first and only then replaces the list — but "the next pass happens
   promptly, not a minute later" is produced by `background.ts:284-294`'s trailing chase, which
   belongs to **track B**. Neither track may test the seam. The risk is concrete: a skipped
   hydration is the price of C's fix, so if the chase does not fire the user waits the same
   minute as before, only for a new reason. **Owner: the integration stage on the batch branch**,
   once B and C are both in — either a test at the seam or an explicit manual-check item.
2. **Track C's implementer is editing `sync-engine.test.ts`, which the test author does not own.**
   Legitimate on its face — the old fakes are unrealistic (`dequeueOp` never removes anything,
   so a second outbox read wrongly still shows the op) — but this is exactly where §13.6's
   separation quietly rots: the code author adjusting someone else's older tests until they go
   green. **Must be read line by line at review: were only the fakes made realistic, or were
   assertions moved too?**

Implementation and tests run **concurrently** inside each track, deliberately: the test author
cannot mirror an implementation that does not exist yet, so §13.6's blindness is enforced by
the clock rather than by a promise.

## Environment obstacle found while cutting the tracks (not batch content)

The machine's default `node` is **v14.21.3** — `C:\Program Files\nodejs` symlinks to it — while
this repo declares `"engines": { "node": ">=24" }`. It breaks `scripts/wt.mjs` (`replaceAll is
not a function`) and `pnpm` outright. `nvm use 24.4.1` does nothing without elevation.
**Workaround in use everywhere, including in every agent's instructions:** make
`$env:Path = "C:\Users\flsfe\AppData\Roaming\nvm\v24.4.1;" + $env:Path` the first statement of
each PowerShell command — verified to be inherited by pnpm's child scripts. **The real fix is
Lev's:** one elevated `nvm use 24.4.1`. Carried to the checkpoint, not fixed here.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| Какой ставить суточный потолок символов у переводчика? Ты делегировал цифру мне («ставлю с запасом и называю на чекпойнте»). | **20 000 символов в сутки**, настраивается переменной окружения. Это ~270× нынешнего живого расхода (измерено: ~74 символа/сутки), а худший случай — около $2 переплаты в месяц, если потолок выжигать полностью каждый день. |
| Если наша база на минуту станет недоступна, переводчик должен продолжать работать (и мы платим без счётчика) или временно отключиться? | **Временно отключиться** (fail closed). Пока счётчик не читается, перевод отвечает «временно недоступен»: карточка всё равно сохраняется и перевод подставится позже. В этот момент синхронизация и профиль уже не работают, то есть человек почти ничего не теряет дополнительно; обратный вариант оставлял бы дыру ровно в том единственном, ради чего работа делается. |
| Если вызов к Google не удался, возвращать ли списанные символы обратно в дневной лимит? | **Не возвращать.** Возврат — вторая запись на пути ошибки, которая сама может не пройти, и он прямо неверен в реальном случае: мы обрываем вызов по таймауту в 2 секунды, а Google мог его выполнить и выставить счёт. Цена сказана вслух: в день, когда вендор лежит, лимит может выгореть на неоплаченных вызовах — видимых последствий нет, в полночь UTC всё обнуляется. |
| Кнопка «Повторить»: отвечать сразу «принято» или отвечать, когда работа реально сделана? Сегодня человек не видит разницы — панель этот ответ вообще не читает (`entrypoints/content/App.vue:846`), состояние карточки приходит из хранилища. | **Отвечать, когда работа сделана** (строгий вариант). Приёмка допускала и слабый — ответить сразу, — но слепой автор тестов потребовал строгого, а он никогда не врёт. Цена всплывёт только если кнопку когда-нибудь заставят крутить спиннер до ответа: крутиться будет дольше (до двух заходов), зато честно. Обратно — одна строка в `single-flight.ts` и правка одного теста. |
| Выставлять ли `TRANSLATE_DAILY_CHAR_BUDGET` руками в проде? | **Нет.** В коде уже 20 000 — то самое число. Переменная нужна только чтобы сдвинуть его, а **`0` — это рубильник**: перевод перестаёт звать вендора вообще, без выката кода. |

### The one place items A and B actually meet — name it at the checkpoint

DD-36 knowingly accepts that a vendor outage burns budget on calls we were never billed for
(reserve before the call, no refund). Item **B** is the reason that could ever matter: an
unlatched retry pass hammering un-translated cards during an hour-long Google outage is the
fastest way to burn the day. The two items do not conflict — B narrows exactly that hole — but
this is the single seam between them and it should be said out loud rather than discovered.
At the measured ~74 characters a day against a 20 000 budget there is no practical risk today.

## Trade-offs accepted by the architecture stage — carry these to the checkpoint

Not deferrals: decisions taken on their merits, with the cost named out loud.

- **Reserve before the vendor call, not record after.** Overshoot: zero. The cost is that
  characters spent on a vendor call that then FAILS are not returned — bounded by the per-IP
  limiter and the 1000-character cap, and cleared at 00:00 UTC. Written into DD-36.
- **The budget is global, not per-caller.** One abuser can spend the day and leave real users on
  the "translation arrives later" path until midnight UTC. That is a denial of *timeliness*, not
  of function, and it is the price of bounding the bill against a caller spread over many
  addresses. It stays open as the per-caller half of **T-17 / DW-7** — deliberately no new
  `T-xx`, because a second home would split one fact.
- **No advisory lock, unlike DD-28**, and DD-36 argues why at length: DD-28's predicate counted
  rows in *another* table, invisible to the statement's snapshot; here the predicate reads the
  very row the statement locks. If the probe's negative control ever stops reproducing, that
  paragraph is the first thing to re-open.
- **One row per day is a global write hotspot.** Free at this traffic (42 vendor calls in the
  product's whole life). The escape — sharding the day into N rows and summing — is named in
  DD-36 and not built.
- **Deploy order is load-bearing:** migration BEFORE backend. A backend deployed first gets
  `PGRST202`, fails closed, and refuses every translation until the function exists. The deploy
  button already runs `supabase db push` before the image (`DELIVERY.md` §5.5), so the ordinary
  path is correct by construction — a hand-rolled deploy is not.

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **A ~3 ms race survives between the Retry button's reset and the pass's closing write** (found by track B's review, measured: the dangerous window is +38…+40 ms of a 40 ms pass; a press landing there is silently lost, the card stays as it was, a second press works). | Pre-existing read-modify-write race in `translation-retry-repository.ts`, of the T-33/DW-21 family — **narrowed by this batch from seconds to milliseconds, not introduced by it**. The real cure is to serialise both writers inside the repository (a read+write `mergeRetryState(edits)` on one chain), which changes `RetryPassDeps` and the blind author's tests: a design addition at the end of a batch, outside the item's fence (§13.8 "discovery outside the fence"). AC-B.3 and AC-B.4 are met without it. Becomes a `DW-xx` carrying the measurement. |
| **A hung translate request now stalls every subsequent translation pass, not just its own** (track B review). | The inherent cost of a latch, and the project already knows this shape: `DW-56` says exactly this about the sync path. Not deferring the *knowledge* — `DW-56` is being extended to name the translation path and the cure (a `fetch` timeout in `request-translation.ts`). The cure itself is in the network layer, outside every track's fence in this batch. |
| **The e2e fake backend accepts any content type on `/translate`, so the harness can never catch a client that drops the JSON header** (track A review). The trap it sets: someone edits the extension's translate call months from now, the whole suite stays green, it ships, and only a live user finds "Translation unavailable" for ever — which will be investigated as a flaky test rather than as a missing check. | The file is `packages/extension/e2e/fake-backend/server.mjs` — another track's territory in this batch, and reaching across a fence for tidiness is what §13.10 forbids. It is the same disease as the already-recorded **DW-114** (the fake has no preflight handler), one line away in the same file. Becomes a `DW-xx` marked "do in one go with DW-114". |
| **The card-limit probe's documented run command does not work as written** (`--env-file=.env` from the repo root → `node: .env: not found`). | Track A's own new block is being fixed on its branch; the identical breakage in the OLDER card-limit block predates this batch and is not track A's surface. A `DW-xx` so both instructions get the same fix once, rather than one of them drifting. |
| **Under a dense stream of enqueues, hydration can be postponed for as long as the stream lasts** (track C review). A hundred-phrase import, each finished translation queueing another op, means nearly every pass finds the outbox non-empty and skips the download — so cards saved on the user's OTHER device do not arrive until the import settles. | Nothing is lost and it self-clears; at ordinary pace (a phrase every few seconds) the gaps between passes are ample. The two alternatives are both worse right now: a "hydrate anyway after N skips" counter reintroduces the exact card-wiping bug on the Nth pass, and the full-merge variant (server list + pending creates − pending deletes) is a second, cleverer copy of reconciliation rules `applyHydration` already owns (DD-26) — in the one place where being wrong costs a lost card. Both the author and the reviewer rejected it on those grounds. `DW-xx` naming the full merge as the escape. |
| `runSync`'s bespoke in-flight latch is not converted to item B's shared seam | Two copies of a subtle concurrency primitive is a real smell, but `runSync`'s copy carries extra conditions (`passSucceeded`, the analytics flush, the trailing outbox check) and rewriting a **working** latch buys the user nothing while risking the sync path. Outside item B's fence (§7). Recorded as a `DW-xx` candidate at close-out. |
