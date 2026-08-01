# Batch journal — batch/shared-deck-state

**Opened:** 2026-08-01
**In it:** The cards deck open/closed state becomes ONE shared state across the watch page and the dashboard: opened on either surface means opened on the other (reverses DD-19's separate-key decision and AC-83's independence clause)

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
| S1 | One shared open/closed state for the cards deck across both surfaces | Full criteria below | `story/shared-deck-state` |
| L1 | The popped-out live chat must get no SayAgain surface at all | AC-L1.1 … AC-L1.3 below | `fix/live-chat-surface` |

**L1 was added after the batch was cut, and that needs justifying against §13.10 ("a batch does
not grow").** It is not new work found along the way — it is a **regression this batch causes**.
The surface router has always mis-routed `/live_chat` (DW-76), but while the two decks had
separate switches the chat window's own key was `false` for essentially everybody, so nothing
was drawn there. Merging the switches makes a deck left open anywhere paint a full-height 300 px
panel over a window whose whole purpose is a narrow chat column. Shipping S1 without L1 means
shipping a visible regression to save one line, which §13.8 does not allow us to defer. Landing
the fix is part of landing S1 safely, not an addition to its scope.

### L1 — no surface in the popped-out live chat

- **AC-L1.1** — On `youtube.com/live_chat` (with or without query parameters) **no** SayAgain
  surface mounts: no right-edge tab, no deck, nothing. The window stays a plain chat column.
- **AC-L1.2** — Every page that legitimately gets a surface still gets it: `/watch` → the watch
  app; home, search, channel and feed pages → the dashboard surface (AC-81). `/shorts`,
  `/embed`, `/live` still get nothing.
- **AC-L1.3** — The file's comment describing which pages get nothing agrees with what the code
  does. It currently does not: line 20 claims live-chat frames get nothing while line 33's
  pattern lets them through.

**Public interface:** none. This is internal routing in
`packages/extension/src/entrypoints/content/index.ts`; no store member, no persisted field, no
component prop changes.

---

### S1 — The deck's open state is ONE state, not two

**Where it comes from:** Lev, 2026-08-01: "колоды на видео и на дашборде ведут себя так,
как будто их открытие/закрытие это разные стейты. Сделай чтоб это был один стейт."

**What happens now.** Two persisted keys in the `local:ui` record: `cards_panel_open` (the
watch-page deck, toggled by the control-bar Cards button) and `dashboard_open` (the dashboard
deck, toggled by the right-edge tab). They were deliberately separated in Story 9.2 —
**DD-19** and **AC-83** both state the independence as intended, on the reasoning that "a deck
left open on a watch page must not surprise-open over the home feed, and vice versa".

**That reasoning is overturned, on Lev's correction (2026-08-01).** The premise behind it was
that an auto-opening deck would cover the player. It does not — on a watch page the deck
occupies the right-hand column where YouTube shows suggested videos, not the video itself. So
the surprise the separation was protecting against is not a real cost, and the split is simply
two switches for one thing.

**Acceptance.**

- **AC-S1.1** — Opening the deck on the dashboard (right-edge tab on a no-video page) and then
  navigating to a video shows the deck **already open** on the watch page, with no second
  click. The mirror holds: opening it on a watch page and then going to the home feed shows it
  already open there.
- **AC-S1.2** — Closing it on either surface closes it for both, by the same rule. Closing on
  the watch page and then opening the home feed must show it **closed**.
- **AC-S1.3** — The single state persists across a reload and across SPA navigation, exactly as
  each of the two used to (this is what AC-83 and Story 5.2 already required per surface; it
  must not regress).
- **AC-S1.4** — **A user who already has the extension keeps a sensible state across the
  upgrade.** Two keys already sit on disk and may disagree. The merge rule must be decided in
  the architecture stage and stated in the migration; whatever it is, the upgrade must never
  produce an error, a lost record, or an undefined value — the ui-state record is versioned and
  its migration chain is the only sanctioned way to change its shape.
- **AC-S1.5** — Nothing else in the ui-state record changes meaning: `current_video_only`,
  `sidebar_open`, `first_capture_hint_done`, `first_run_language_prompted` keep their current
  behaviour and their persistence.
- **AC-S1.6** — The two surfaces still keep their own **entry points** — the control-bar Cards
  button on a watch page, the right-edge tab on a no-video page. Only the state behind them is
  shared. The dashboard tab is still shown at 0 cards (AC-81), and the watch deck still has the
  "Current video only" filter that the dashboard deck does not (AC-83).

**Public interface.**

```ts
// stores/ui.ts — ONE piece of state and one setter/toggle pair replace the two.
deckOpen: Ref<boolean>
setDeckOpen(value: boolean): void
toggleDeck(): void
```

`cardsPanelOpen` / `setCardsPanelOpen` / `toggleCardsPanel` and `dashboardOpen` /
`setDashboardOpen` / `toggleDashboard` are removed rather than aliased: an alias would leave
two names for one fact and invite the split to grow back (§1.1, one fact one home). Both
`content/App.vue` and `content/DashboardApp.vue` read and write the single member.

The persisted record (`lib/storage/ui-state.ts`) collapses `cards_panel_open` and
`dashboard_open` into one field, at a **new schema version** with a migration. The field's
name and the merge rule are the architecture stage's to fix.

**Documents this invalidates — all shared, so all corrected on the batch branch (§13.2):**
`docs/mvp/dd.md` DD-19 (the "own persisted ui-state key" sentence), `docs/mvp/srs.md` AC-83
(the "independent of the watch-page panel state" clause), and the coverage row in
`packages/extension/e2e/COVERAGE.md` that names `dashboard_open` as its own key.

**Tests that assert the opposite and must be re-aimed, not patched:**
`packages/extension/src/stores/ui.test.ts` (the case titled "independent of cardsPanelOpen"),
and the `dashboard.spec.ts` persistence case.

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `story/shared-deck-state` (S1) | architecture → `366b3a6` (DD-30, on this branch); implementation → `e704716`; tests in progress | — | — |

**On the batch branch, by the orchestrator:**
- `docs/mvp/srs.md` **AC-83 reversed**, with the old reasoning and its false premise kept
  visible rather than overwritten.
- `docs/README.md` — the docs map said `DD-01…27`, stale since DD-28.
- `deferred-work.md` **DW-76 severity raised** — and this one is not housekeeping, it is §7.2:
  our own change invalidated the entry's assessment. While the decks had separate switches the
  live-chat popout's own key was `false` for almost everyone, so nothing was drawn there and
  "cosmetic" was true. With one shared state a deck left open anywhere now opens a full-height
  panel over a window whose whole purpose is a narrow chat column.
- **`packages/extension/e2e/COVERAGE.md` is deliberately left to the track**, not taken here:
  the test author is re-aiming the rows anyway, and two editors on one file across two branches
  is a merge conflict that hides exactly the contradiction §13.2 warns about.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **`getState()` does not wait for the write queue.** Two distinct races hide behind that one sentence, and the review corrected me on the second: **(a)** a click landing between the surface appearing and the read returning — pre-existing, named in DD-30, and genuinely **not widened**; **(b)** a remount whose `hydrate()` reads the disk before a just-pressed toggle has landed — and this one **is** marginally new, because the old `setState` wrote in one step while `patchState` reads then writes, adding one storage round-trip between the press and the value being on disk. | Deliberately not fixed, but the wording is corrected here because "not widened" was true of (a) and false of (b), and in six months that imprecision would read as "this was all checked". (b) is practically unreachable: it needs a remount inside one storage round-trip of a press, and no code path writes `deck_open` and navigates at once — pressing a card navigates but does not touch `deck_open`; the X and the Cards button do not navigate. The fix, when someone next opens that file, is the one line `cards-repository` already has: await the write queue before reading. |
| **`docs/mvp/dd.md` §4.4 says "Four stores" and lists Phrases / Settings / Auth / Review — the UI store is missing from the list entirely.** | Pure discovery, pre-existing, and unrelated to this item's subject: the section undercounts, it does not contradict our change. `doc-keeper` material. |
