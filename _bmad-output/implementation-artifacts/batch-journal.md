# Batch journal — batch/replay-parity-and-races

**Opened:** 2026-08-01
**In it:** Dashboard deck replay parity with the watch-page deck (card must reopen and the phrase must play once, then pause); DW-49 sign-out race resurrecting cards into another account; DW-50 non-atomic server-side card limit

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| B1 | Dashboard deck replay does not behave like the watch-page deck | Full criteria in **B1** below | `fix/dashboard-deck-replay` |
| B2 | DW-49 — sign-out race resurrects the departed account's cards, and a later sign-in leaks them | Full criteria in **B2** below | `fix/signout-epoch-guard` |
| B3 | DW-50 — the server-side 100-card limit is not atomic | Full criteria in **B3** below | `fix/card-limit-atomic` |

Written before distribution (§13.4). Each item states the observable behaviour AND the public
interface, because the interface is what `test-author` writes against without reading the
implementation (§13.6).

---

### B1 — Playing a card from the DASHBOARD deck must behave exactly as from the watch-page deck

**Where it comes from:** Lev, 2026-08-01, against production `1.0.1`.

**What happens now.** `entrypoints/content/DashboardApp.vue:204-208` (`onCardsPlay`) calls
`adapter.navigateTo(...)` and nothing else. The watch-page twin
(`entrypoints/content/App.vue:944-967`) first `await`s
`setPendingCardReplay({ cardId, videoId, setAt })` — the one-shot, reload-surviving handoff
(`lib/storage/pending-card-replay-repository.ts`) that the destination page consumes on mount
(`App.vue` `resolvePendingReplay` → `armPendingReplay` → `openCardReplica` +
`replayPendingCard`). Without that record the destination has nothing to consume: the video
opens at `?t=`, plays through the phrase and carries on, no card, no pause.

**Acceptance.**

- **AC-B1.1** — On a no-video YouTube page (home / search / channel), pressing Play on a card
  in the dashboard deck navigates to that card's video and, once the page has loaded and any
  pre-roll ad has finished, the prefilled capture popup for that card opens by itself and
  stays open — the same popup, in the same state (phrase, stored translation, green saved
  check), that the watch-page deck produces (AC-77, FR29).
- **AC-B1.2** — On that arrival the phrase plays **once** and playback **pauses at the end of
  the phrase** — it does not run on into the next line. Identical to the watch-page path,
  which is `replayPendingCard` → `replayFragment(start, end)` with the per-word end.
- **AC-B1.3** — No `POST /translate` is issued by that arrival: the replica shows the card's
  stored translation (T-59).
- **AC-B1.4** — The handoff stays one-shot: a plain reload of that destination video
  afterwards does **not** reopen the card (AC-77's last clause), and a dashboard Play whose
  handoff write fails still navigates — the video opens at the moment, only without the
  auto-opened card (the watch page's existing degradation, `App.vue:960-965`).
- **AC-B1.5** — Nothing about the watch-page deck changes: same-video Play and cross-video
  Play from a watch page keep their current behaviour, including the in-page (no reload)
  navigation and the ad-deferred same-video seek (AC-88, AC-90, DD-23).

**Public interface.** No new module, no new type. `DashboardApp.vue`'s `onCardsPlay` becomes
`async (id: string) => Promise<void>` and calls the already-exported

```ts
setPendingCardReplay(rec: PendingCardReplay): Promise<void>
// PendingCardReplay = { cardId: string; videoId: string; setAt: number }
```

from `lib/storage/pending-card-replay-repository`, awaited **before**
`adapter.navigateTo(card.video_url, card.timestamp_seconds)`, with a failed write logged and
the navigation still performed. `CardsPanel`'s `@play` contract is unchanged.

**Docs this item invalidates.** `docs/mvp/srs.md` AC-83 says only "clicking a card navigates
to the card's video at its timestamp" — silent about the card reopening, which is what let the
two paths diverge. AC-83 is a **shared document**, so it is corrected on the batch branch
(§13.2 duty 3), not in the track.

---

### B2 — DW-49: a sign-out landing mid-fetch must not write the departed account's data

**What happens now.** `runSyncPass` (`lib/sync/sync-engine.ts:31-35`) reads the session once at
the start, then does a network round-trip and writes the downloaded list via `applyHydration`
(`:113-122`) with no re-check. A Sign out pressed during that fetch completes — session
cleared, card cache emptied, outbox cleared — and the late response then writes the departed
account's cards back into `chrome.storage.local`. The next pass sees no session, does nothing,
and clears the alarm; nothing ever removes them. A **different** account signing in on the same
machine then bulk-uploads those foreign cards into its own cloud (`runMergeOnce`). The same
hole exists for the profile cache in `entrypoints/background.ts:208-218`
(`fetchAndCacheProfile` → `profileCacheRepo.setCachedProfile`).

The sign-out **epoch** already exists for exactly this class of race — `background.ts:71`,
bumped at `:247` before anything is cleared — but is consulted in one place only:
`lib/sync/authed-request.ts:111`, before persisting a refreshed token.

**Acceptance.**

- **AC-B2.1** — If a sign-out occurs at any point after a sync pass has read the session and
  before that pass writes the hydrated card list, the write is dropped: the local card store is
  left as the sign-out left it (empty). The pass reports itself as not hydrated.
- **AC-B2.2** — The same for the profile cache: a profile fetch whose sign-out landed while it
  was in flight does not write `local:profile-cache`.
- **AC-B2.3** — The guard fires on **sign-out having happened at all**, not on "there is no
  session now" — so *sign out, then immediately sign in as another account* is also caught
  (the reason the epoch is used rather than a re-read of `getSession()`).
- **AC-B2.4** — No behaviour change when no sign-out occurred: an ordinary pass hydrates
  exactly as before, and the merge/limit/align-on-403 paths are untouched.
- **AC-B2.5** — A dropped write is silent for the user — no notice, no error. Nothing is
  retried on its account; the next pass after a fresh sign-in hydrates normally.

**Public interface.**

```ts
// lib/sync/sync-engine.ts
export interface SyncPassDeps {
  // …existing members unchanged…
  /** Monotonic counter bumped at the START of every sign-out. Snapshotted when the pass
   *  begins; re-read immediately before applyHydration. A changed value means a sign-out
   *  landed during the pass and the download belongs to an account that has left. */
  getSignOutEpoch(): number
}
```

`SyncPassResult` keeps its shape; a dropped hydration reports `hydrated: false` (and, for a
pass that otherwise drained, `status: 'flushed'` — the outbox really did drain).

In `entrypoints/background.ts`, `fetchAndCacheProfile` snapshots `signOutEpoch` before the
request and skips `profileCacheRepo.setCachedProfile` if it moved; its return value is
unchanged (`GetProfileResponse | null`), because the caller still legitimately wants the
freshly-read profile for the reply it is composing.

**Not in scope** (stays DW-49-adjacent, do not grow the item, §7): the general
`fetch`-has-no-timeout gap (DW-56), the outbox stall (DW-60), and DW-51's "a card saved during
hydration vanishes". Those are separate register entries and separate windows.

---

### B3 — DW-50: the server-side card limit must be atomic

**What happens now.** `packages/backend/src/services/cards-service.ts` checks then inserts,
with nothing between them: `create` counts at `:104` and inserts at `:122`; `bulkCreate` lists
at `:142`, trims in TS at `:150` and inserts at `:154`. N parallel `POST /cards` from an
account at 99 all read 99, all pass, all insert. Two parallel bulk uploads can roughly double
the cap. The extension's own pre-check is not a defence — it is the client, and the whole point
of the server backstop is that the client may be wrong or absent.

**A single-process promise-chain is not sufficient here and must not be used.** The backend
runs on Cloud Run (`docs/DELIVERY.md` §5), which scales horizontally; per-process
serialization would be a guard that reports success while the race stays open across
instances. The enforcement has to be in the one place all instances share — the database.

**Acceptance.**

- **AC-B3.1** — Given a free account holding exactly `card_limit - 1` cards, N concurrent
  `POST /cards` with distinct new cards result in **exactly one** stored card and N-1 answers
  of `403 limit_reached`; the account never exceeds `card_limit`.
- **AC-B3.2** — Given a free account at exactly `card_limit`, concurrent bulk uploads store
  **nothing** further; given one below the cap, concurrent bulk uploads together store no more
  than the remaining slots, and the cards that survive are the ones the existing policy
  chooses — the newest incoming by `created_at`, dedup'd by natural key
  (`selectBulkCardsWithinLimit`). That policy keeps its single definition site in TypeScript;
  the database enforces only the count.
- **AC-B3.3** — The idempotent-re-save carve-out survives: an account at exactly the limit
  re-saving a card it already owns (same id) is stored/updated, not rejected (AC13). The
  known narrower gap for a re-save under a *different* id stays as it is (DW-5) — this item
  does not close it and does not widen it.
- **AC-B3.4** — A pro account (`subscription_status = 'active'` → `card_limit === null`) is
  never counted and never limited; the `active → unlimited` rule stays derived in
  `ProfilesService.getProfile` alone, and `FREE_CARD_LIMIT` keeps its single home in
  `@say-again/shared` (T-57). No literal `100` appears in SQL.
- **AC-B3.5** — Error mapping is unchanged from the caller's point of view: a store failure of
  the enforcement path is `503 service_unavailable` (transient, retried), a limit rejection is
  `403 limit_reached` (non-transient, dropped from the outbox and reconciled by align-on-403,
  T-48). A rejection must never surface as a 503, and an outage must never surface as a 403.
- **AC-B3.6** — A fresh environment can be built from `supabase/migrations/` alone: the new
  function ships as a migration file in that directory, which is the source of truth
  (`docs/DELIVERY.md` §5.5, DW-61). Deploy order is stated in the file's header — the
  migration is applied **before** the backend that calls it, or the calls 503 until it exists.

**Public interface.**

```ts
// packages/backend/src/providers/cards-repository.ts — CardsRepository grows ONE member.
/**
 * Insert `card` for `userId` only if the account is within `cardLimit`, deciding and
 * inserting inside ONE database statement so concurrent callers cannot both pass the check.
 * `cardLimit === null` means unlimited (no counting at all).
 * Returns `'stored'` when the row was written (including an idempotent re-save of a card the
 * user already owns) and `'limit_reached'` when it was refused for the cap.
 * Throws the raw store error for the service to map, like every other member.
 */
createWithinLimit(userId: string, card: Card, cardLimit: number | null): Promise<'stored' | 'limit_reached'>

/** Same rule for the bulk path: `candidates` arrive ALREADY ordered and trimmed by the
 *  caller's policy; the database stores the longest prefix that fits under the lock and
 *  returns how many it stored. */
bulkCreateWithinLimit(userId: string, candidates: Card[], cardLimit: number | null): Promise<number>
```

`CardsService`'s own surface (`create`, `bulkCreate`, …) does **not** change: `create` still
returns `Promise<void>` and still throws `limitReached()`; `bulkCreate` still returns
`Promise<void>`. The route contracts (`POST /cards`, `POST /cards/bulk`) are untouched.

**The architecture stage (§13.5) owns the SQL shape** — one function or two, how the per-user
serialization is taken, and the `DD-xx` that records it. It runs on this branch before B3 is
distributed; the interface above is the contract it must satisfy, not a prescription of its
body.

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `fix/dashboard-deck-replay` (B1) | implementation → `2c82465`; tests in progress | — | — |
| `fix/signout-epoch-guard` (B2) — **MERGED into the batch, reviewed clean, no findings** | implementation → `09e9b5b`; tests → `4d8b6fe` (14 new, AC-B2.1/3/4/5 green) | **returned 2026-08-01** | **AC-B2.2 unprovable where the code lives.** `fetchAndCacheProfile` sits inside `entrypoints/background.ts`, whose only export is `defineBackground(...)`, so no test can reach it. The guard may well be right; nothing would tell us the day it is removed. AC-B2.2 is an acceptance criterion **and** this item is a cross-account data leak, so §13.8 forbids letting it through unproven on both counts. Sent home to extract the function into `lib/profile/fetch-and-cache-profile.ts` with injected deps — the fourth use of the pattern `runSyncPass` / `runAuthorized` / `performSignOut` already follow. Behaviour must not change; the test stage returns after it for AC-B2.2 alone. |
| `fix/signout-epoch-guard` (B2), 2nd return | review → wiring VERIFIED by eye (one counter, one bumper, one reader, read at call time; all five ACs met) | **returned again 2026-08-01**, fixed → `2e3d177` | **A FOURTH write of the class DD-29 forbids, unguarded:** the `profile/patch` handler awaits `PATCH /profile`, then reads the profile cache and writes it back merged — and that merge carries `subscription_status` and `card_limit`. Not in B2's acceptance criteria, but DD-29 makes the RULE the deliverable, and §13.8 forbids deferring anything touching security. What saved us until now was an accident of ordering, not a check, and this cache has no serialising write-queue (unlike `cards-repository`), so its read-modify-write is genuinely divisible. Fixed on the same branch — four lines, same file the track already holds. |
| `fix/dashboard-deck-replay` (B1) | impl `2c82465` → tests `ab1fe51` → review → fixes `dce0e5a` + `162fcfd` | **returned once** | **The same-video branch IS reachable from the dashboard surface.** The dashboard was built assuming no no-video page carries a `v` param — true of home/search/channel, false of the popped-out live-chat window, which slips through the surface filter (now DW-76). There, Play wrote a one-shot replay record that nothing consumed, and it later fired in the stream's own tab. Guarded. Two test assertions that could not fail were also fixed. |
| `fix/card-limit-atomic` (B3) | arch `77058cc` (DD-28) → impl `1f11aea` → tests `35e7d50`/`41e4b0e`/`8ee2851` → review → fixes `3df3d6b` | **returned once** | Six findings, **none in the SQL or the enforcement path** — the reviewer proved that mechanically, stripping comments from both versions and diffing 231 lines of executable SQL byte-for-byte. What came back was everything around it: the concurrency probe was compiled by nothing (a rename would have broken the only proof of the money boundary in silence); the migration header claimed a state that was no longer true; the deploy checklist could not catch a backend shipped ahead of its migration; a comment promised a lock optimisation Postgres does not perform; and a routine pro-account re-upload was logged as an error. |

**B2 final state (merged `2026-08-01`).** All four writes of DD-29's class are guarded and
proven: the refreshed token (pre-existing), the hydrated card list, the profile cache on read,
and the profile cache on a settings write. 28 tests, each paired with a negative control on the
same inputs. Two extractions were commissioned — `lib/profile/fetch-and-cache-profile.ts` and
`lib/profile/patch-and-cache-profile.ts` — **not to change behaviour but to make the guards
provable**: both guards sat inside `background.ts`, whose only export is `defineBackground(...)`,
so nothing could have caught either being removed later. The review verified the wiring by eye
across all four composition sites (one counter, one accessor, read at call time, bumped before
any clearing) and confirmed there is no fifth unguarded site. **What no test can ever cover
here** is that wiring itself; it is an eyeball check by design, and it is the reason it was
made an explicit review instruction rather than left to notice.

**On the batch branch (§13.2 duties 3 and 4), by the orchestrator:**
- `docs/mvp/dd.md` — **DD-28** (B3's design, written by the `architect` stage) and **DD-29**
  (the sign-out-epoch rule B2 applies; the defect was an unstated rule, not a missing
  mechanism, so the rule is the deliverable).
- `docs/mvp/srs.md` — **AC-83** corrected. It said only "clicking a card navigates to the
  card's video at its timestamp", silent about the card reopening, which is exactly what let
  the dashboard and watch-page paths diverge unnoticed. It now points at AC-77's full
  behaviour.
- `docs/mvp/dd.md` — **DD-29 corrected after review.** Its first draft said "three sites are
  guarded, and the list is meant to be exhaustive"; the review then found a fourth that had
  been there all along. The entry now states the general rule and demotes the list to an
  appendix, and records why the profile cache is the weakest of the four (no serialising write
  queue behind it, unlike the card repository).
- **The two B3 database functions are applied to the DEV project** (2026-08-01), by
  `execute_sql` rather than `apply_migration` **on purpose**: the migration file keeps its own
  version key `20260801093000` and must be applied by `supabase db push` under it, so recording
  a different version now would leave the history disagreeing with the folder — the defect
  DW-61 was about. Both are `create or replace`, so the later push is a harmless re-run.
  Verified on dev: both present, `prosecdef = false` (SECURITY INVOKER), `search_path` pinned
  empty, EXECUTE granted to `service_role` and denied to `anon`/`authenticated`. **This also
  closed the one thing the implementer could not check:** plpgsql compiles a function body only
  at CREATE time, so until this moment nothing had validated the bodies at all. Both compiled.
  **PROD is untouched — Lev's call (see the questions table).**
- `docs/mvp/dd.md` — **DD-17 and DD-19 corrected.** DD-17 still stated that the dashboard
  deliberately writes no replay intent "because it has no replay opener to hand it to". That
  sentence was not merely stale — **it is the reasoning that produced the defect**, and it was
  wrong on its own terms: the intent is not handed to an opener on the departing surface at
  all, it is written to storage and consumed by the destination, which is a watch page either
  way. The correction keeps the error visible rather than quietly overwriting it, because a
  silently-rewritten document tells the same lie a second time.
- `docs/DEV_RULES.md` — **§10 and §13.2 now declare the card-limit atomicity probe as a manual
  gate.** Found by the B3 review: the probe's mandatory-run rule lived only in
  `packages/backend/README.md`, while the two rulebooks a batch orchestrator and a deployer
  actually read said nothing — a one-way reference, and §10's own rule is that manual checks
  are declared, not assumed.
- `_bmad-output/implementation-artifacts/deferred-work.md` — **DW-49 and DW-50 closed**;
  **DW-75…DW-81 registered** (the deferred table below); **DW-73 corrected twice** with
  measurements from this batch. The part of the DW-50 closure that matters most is not the
  closure: its text recommended a per-user promise chain in the service, and that recommendation
  is now explicitly killed in the Resolved line, because a bad recommendation outliving a closed
  entry is more dangerous than an open debt — it reads as a solution.
**Assembly (§13.2 duty 1 and 2).** All three tracks merged. On the batch branch: backend
typecheck clean and **279 tests green**, extension typecheck clean and **632 tests green**, and
the **card-limit atomicity probe 22/22** against dev — including its negative control, which
reproduces the old count-then-insert shape and loses the race, so the passing numbers mean
something. **Full e2e suite: 208/208 green** (8.9 min) — and no sign of DW-73's one-random-failure pattern
in any of the four full runs this batch produced. **Live-YouTube suite: 4 passed, 0 failed,
0 inconclusive**, including the deck jump landing on the saved moment after waiting out a real
**75-second** pre-roll ad, and the abandoned-jump check confirming a user who changes their mind
is not yanked later. That is the run that matters most for B1, because it is the only place with
a real router, a real player and real ads.

**Assembly caught a defect neither track could see, which is the whole argument for this step.**
Two of B3's SQL guard tests were green in the track worktree and **red on the batch branch, on
identical content**. The guard strips `--` comments before checking that no literal `100` and no
subscription vocabulary appear in the executable SQL. Its stripper used `/--.*$/`, and in
JavaScript `.` does not match `\r`. This repo checks out CRLF on Windows, so once the file had
been committed and checked out into the main worktree every line ended `…\r`, the match failed,
**the stripper silently stopped stripping**, and the guard read the file's own header prose —
which explains why `100` and `subscription_status` must not be in the SQL — as executable SQL.
The track never saw it because the agent had written the file there with LF endings.

It failed loudly, which is the safe direction, but the defect has a quiet direction too: a guard
whose verdict depends on the reader's git configuration rather than on the file is not a guard.
Fixed at both ends (normalise on read **and** in the stripper), with six new tests including one
that reads the real migration, converts it to CRLF in memory, and asserts both forms strip
identically — the invariant, re-proved on every run instead of depending on someone remembering
why. The author also audited the other three per-line regexes in those files and found a fourth
that was **right by accident**: `[^;]+` swallowed the `\r` and a `.trim()` happened to remove it.
Hardened.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| **B3 — the new database functions have to be applied to Supabase, and applying anything to a live project is your call.** Nothing works until they exist: the backend would call a function that is not there, get an error, and every card save would sit in the client's queue until it appeared (self-healing, but nothing reaches the cloud meanwhile). | Shipped as a migration **file** only, with the deploy order stated in its header — the same posture migration 009 had before you applied it by hand. **I will apply it to the DEV project myself** before the checkpoint, because otherwise the manual check-list for B3 cannot run at all. **PROD is untouched and stays yours** — it needs applying before the next backend deploy. |
| **B1 — the dashboard's Play button now does one tiny thing before it navigates (writes the handoff note), so there is a sub-millisecond gap between the press and the page changing.** Should the button acknowledge the press at all (a pressed state, a disabled moment)? | **No acknowledgement added.** The watch-page button has none either, and a difference between the two surfaces is precisely the illness this item is curing. If you want feedback on the press, it is a separate task and it must be done on both surfaces at once. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **The first-sign-in merge still uploads whatever is in the local card store without checking whose it is.** B2 closes the way foreign cards *got* into local storage; it does not close what happens if they get there by some other, not-yet-found route. Fix direction: stamp the local store with its owner and refuse to upload what is stamped for someone else. | Discovery outside the item's fence (§7 — items do not grow). It is a second line of defence behind a hole that is now closed, not an open path a user is on today. Becomes a new `DW-xx` at assembly, and is named in DD-29's consequences so it cannot be lost. |
| **Deleting a card from the dashboard shows "Couldn't delete — try again." but the actual reason goes nowhere** — not even to the browser console, unlike the handlers either side of it. Same in the watch-page app. | Outside B1's fence, and it leaves nobody on a broken path: the user is told, correctly, that the delete failed. Diagnostic quality only. Becomes a new `DW-xx`. |
| **Pressing Play on a card whose video has been deleted or made private navigates to a dead page and says nothing.** The handoff note is written and simply expires unused. | Outside B1's fence. Real but pre-existing on both surfaces, and the honest fix is a product decision (what should the panel say about a card whose video is gone?) rather than a patch. Becomes a new `DW-xx`. |
