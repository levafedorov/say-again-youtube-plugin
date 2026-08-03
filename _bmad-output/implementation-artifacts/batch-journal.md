# Batch journal — batch/posthog-analytics

**Opened:** 2026-08-02
**In it:** PostHog product analytics: core/review/retention/reliability events, anonymous install id, no autocapture, no session recording, uninstall URL with a one-question page

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

One source, one item list: Lev's message of 2026-08-02. `prod-reports/` holds nothing new and
the extension has no public complaint channel yet.

> Install PostHog, prepare the metrics and everything for my manual test.
> Core: `phrase_selected` → `phrase_saved` → `phrase_replayed`.
> Review: `review_session_started` (with `cards_overdue_count`, `days_overdue`) →
> `review_card_rated` (easy/normal/hard) → `review_session_completed`.
> Retention: `session_started`. Reliability: `subtitle_conflict_detected`,
> `subtitles_unavailable`, `error_occurred`. Churn: uninstall URL with an anonymous UUID plus
> one "why" question on the page. `autocapture: false`, `disable_session_recording: true`,
> anonymous UUID on first run, no account data.

**Answered by Lev at intake, before anything was distributed:** he will create the PostHog
project and hand over the key; ratings go out as the **four** real values, not three; **no
opt-out toggle** in this batch, disclosure only; the goodbye page is hosted **on our own
backend**, beside the review relay.

### Two things the request assumes that are not true of this codebase

Both were found by the code survey and both change the work, so they are settled here rather
than discovered inside a track.

1. **There is no such thing as a "subtitle conflict" in this code.** Nothing detects a rival
   extension or a caption clash. Two different real things could be meant, and both are worth
   knowing about, so the event carries a `kind` discriminator instead of guessing — see AC A2.8.
2. **The ratings are four, not three** (`again | hard | good | easy`,
   `packages/shared/src/srs/types.ts:8`). Lev chose the four.

### The decision that shapes everything else

**A new `host_permissions` entry costs every existing user a disabled extension.** Adding
`https://*.posthog.com/*` to the manifest of an already-published item makes Chrome
**disable the extension for existing installs until each user re-accepts the new permission**,
on top of a fresh review. That price is not worth paying for analytics, and it is avoidable:
`api.say-again.app` is already in `host_permissions`, so the events can be posted to our own
backend, which forwards them to PostHog server-side.

Three things fall out of that, and they are why this is the recommended shape rather than a
preference (the architecture stage decides on the merits, but must answer these):

- **No permission change, so no forced re-accept and no re-review on that ground.**
- **The PostHog key never ships in the extension bundle.** It lives in the backend
  environment. A key inside a downloadable client is readable by anyone who unzips the store
  package.
- **`docs/store/listing.md`'s claim that our backend "is the only remote origin the extension
  contacts" stays true.** One fewer contradiction to fix in a document the store's own review
  cross-checks against the manifest.

## Items and acceptance

Acceptance is the observable behaviour that decides *done*, written before distribution
(§13.4).

| # | Item | Acceptance | Track |
|---|---|---|---|
| A1 | Transport, identity and the goodbye page | AC A1.1 – A1.11 | `story/analytics-transport` |
| A2 | The events at their real call sites | AC A2.1 – A2.9 | `story/analytics-events` (cut **after** A1 merges) |
| A3 | Disclosure — listing, privacy policy, docs | AC A3.1 – A3.4 | the batch branch (§13.2 duty 3) |

The two tracks are **serialized, not parallel**: A2 calls the seam A1 creates, so it cannot
compile until A1 has landed. This is a dependency, not a surface overlap, and §4.1's remedy is
the same — serialize.

---

### Item A1 — transport, identity and the goodbye page

**AC A1.1 — an anonymous install id, minted once and never derived from an account.** On first
run the extension mints a random UUID and stores it. It is the same on every later run, it is
**not** cleared by signing out, it is **not** part of the cloud-synced settings record, and it
is not derivable from the email, the Supabase user id, or anything else about the person.

**AC A1.2 — nothing about the account or the content ever leaves.** No email, no Supabase user
id, no access token, no phrase text, no translation, no video title, no video URL, no
transcript, no page URL, no referrer. This is the criterion with teeth: it must be enforced by
the code, not by the discipline of whoever adds the next event, and it must hold **even for a
caller that tries to send them** (see the interface below).

**AC A1.3 — no autocapture, no session recording, no page views.** Nothing is collected that
was not explicitly named in an event. In particular nothing reads the DOM: the extension's own
shadow DOM contains the phrase text and the video title as rendered text, so a blanket capture
would exfiltrate exactly what AC A1.2 forbids.

**AC A1.4 — no new browser permission.** The built `manifest.json` asks for the same
permissions and the same hosts as before this batch. A diff of the manifest against `main`
shows no new entry.

**AC A1.5 — with no key configured, nothing reaches PostHog and nothing user-visible
changes.** *(Amended by the architecture stage, 2026-08-02 — DD-32.)* The extension always
posts to **our own origin**, which it already contacts for translation and sync; whether
analytics is configured is a **backend-only** state, and `POST /a/e` answers `204` either
way so the client cannot tell and does not retry into a hole. **No third party is contacted,
no error is logged, and no user-visible behaviour changes.** This is the state the store
build is in until a key is set, and it is also what protects a developer running the stack
without one.

The original clause — "no network call is attempted" — was dropped deliberately, not
overlooked. Keeping it would require a compiled-in client switch, and then turning analytics
on becomes a store submission and a review cycle instead of an environment variable and a
redeploy, which is one of the main reasons the transport goes through our backend at all.
Two guarantees cannot both hold; this is the one worth keeping.

**AC A1.6 — events survive the worker being evicted.** MV3 kills an idle service worker within
seconds. An event raised just before that must still arrive; losing events because the worker
went away between raising and sending is not acceptable. *(Mechanism changed 2026-08-02, the
guarantee did not: MV3 wakes the worker in order to deliver a message, so the eviction window
is closed by the wake rather than by a same-context storage write. The residual is different
and is stated rather than hidden — a page destroyed inside the message's flight loses at most
one event. Eviction survival and page-teardown survival are different promises; this criterion
asks for the first.)*

**AC A1.11 — the analytics queue has exactly one writer.** `local:analyticsQueue` is written by
the background worker and by nothing else; every other context reaches it by message. *(Added
2026-08-02 by the review. It is the whole of the fix for a defect that was unreachable in A1
and would have become routine the day A2 wired eleven call sites in content scripts — and
without a criterion it is a convention any one of those eleven sites could quietly break.)*

**AC A1.7 — analytics can never break the product.** Every failure path — the backend down,
the key wrong, PostHog rejecting the payload, the queue full — is silent to the user and
changes nothing about what the extension does. A save still saves, a replay still replays.

**AC A1.8 — uninstalling opens the goodbye page, carrying the anonymous id and nothing else.**
Removing the extension from `chrome://extensions` opens a page on our backend whose URL carries
the install id only. The page asks **one** question about why, records the answer against that
id, and thanks the person. It renders on a phone and it does not ask for an email address or
anything else identifying.

**AC A1.10 — every event says which environment it came from, and the server is what says
it.** Each event carries `environment` (`dev` | `prod`), stamped **by the backend from its own
configuration**, never by the client and never overridable by a request. *(Added 2026-08-02
after Lev found that a free PostHog organisation is limited to one project, so dev and
production must share it.)* This is part of the transport being correct rather than an
addition to the item: without it, Lev's manual testing is permanently indistinguishable from
real usage in the only dataset the batch exists to produce, and analytics events cannot be
selectively deleted. The client must not be able to set or influence it — a stamp a caller can
forge is not a separation. Splitting into two PostHog projects later must then require **no
code change at all**: a different `POSTHOG_API_KEY` on the production service and nothing else.

**AC A1.9 — the goodbye page is safe on its own.** It carries its own Content-Security-Policy,
not the review relay's — the relay's header is written for a page that is framed *by YouTube*
and would be wrong for a page a person lands on directly.

---

### Item A2 — the events

Every event carries the install id and nothing else identifying. **Property lists are
exhaustive**: anything not named here is not sent.

**AC A2.1 — `phrase_selected`** fires when a person selects subtitle text and the capture popup
opens. It fires for a selection on YouTube's own caption line **and** on our rolling strip, and
it does **not** fire when a saved card is reopened from the deck (that is a replay, not a
selection). Properties: `source` (`native` | `strip`), `word_count`, `has_per_word_timing`,
`native_language_set`.

**AC A2.2 — `phrase_saved`** fires once per card that actually reaches storage — not once per
attempt, not again when the card later syncs to the cloud, and not once per card during the
bulk upload at first sign-in. Properties: `word_count`, `had_translation`, `translation_lang`,
`precise_timing`, `deck_size_after`. **It is raised inside `stores/phrases.ts`'s `save()`,
after the local write succeeds — not by the container that calls it.** *(Decided 2026-08-02
after the blind test stage: raised in `App.vue`, this criterion is provable by nothing. Vue
single-file components are not unit-tested in this project (`A-08`), so the one number the
whole batch exists to produce had no test at any layer, and a future edit to the container
could double it or lose it silently. In the store, "once per card that reaches storage" becomes
a property of the module rather than of a container's discipline. The store is already the
single funnel — the first-sign-in bulk upload goes through the worker's merge service and never
touches `save()`.)*

**AC A2.3 — `phrase_replayed`** fires for each surface a person can replay from, and says
which: `surface` ∈ `capture_popup` | `capture_loop` | `deck_same_video` | `deck_cross_video` |
`strip_line` | `review_card`. Two rules decide whether this event is worth anything: the
automatic first play of a review card is **not** a replay (it is not user-initiated), and
`strip_line` replays the whole caption line rather than a saved phrase, so it must be
distinguishable and must not silently inflate "people replay their saved phrases".

**AC A2.4 — `review_session_started`** fires when a session actually begins — not when the
start screen opens, and not when the sheet lands on "all caught up". Properties:
`cards_overdue_count`, `days_overdue` (the most overdue card in the queue), `session_size`.
**`days_overdue` is whole days, floored** — a card twelve hours late is `0`, not `1`. *(Settled
2026-08-02: the criterion did not say, and the choice decides whether the commonest value in
the whole dataset is zero or one.)*

**AC A2.5 — `review_card_rated`** fires once per rating with `rating` ∈ `again` | `hard` |
`good` | `easy` — the four real values. Properties: `rating`, `reps`, `interval_days_after`,
`position_in_session`. No card id, no phrase.

**AC A2.6 — `review_session_completed`** fires when the summary is reached, with the four-way
breakdown as **four flat properties** — `tally_again`, `tally_hard`, `tally_good`,
`tally_easy` — and `cards_rated`, which is **distinct cards finished**, not ratings given.
*(Settled 2026-08-02: the criterion said only "and `cards_rated`". Rating a card `Again` and
then `Good` is one card and two ratings, so the two readings diverge — and the sum of the four
`tally_*` already gives ratings given, which would make `cards_rated` redundant under the
other reading. It is what decides what "12 cards a session" means.)* *(Corrected 2026-08-02: this criterion said "the four-way
`tally`", and `AnalyticsValue` admits no objects, so a nested `tally` is dropped in full. The
blind test author holds a test that proves it is dropped, so the wording had to move rather
than the code.)* A session **abandoned** raises a distinct `review_session_abandoned`
with `cards_rated` — otherwise started ≫ completed with no way to tell why, which makes both
numbers useless. A page reload aborts a session silently today; that shows up as an abandon
with no event, and the check-list says so rather than pretending otherwise.

**AC A2.7 — `session_started`** fires once per period of use, not once per page. The extension
remounts on every video change, so a ten-video evening must produce **one** session, not ten: a
new session starts only when the last activity was more than 30 minutes ago. Properties:
`surface` (`watch` | `dashboard`), `days_since_install`.

**AC A2.8 — `subtitles_unavailable`** fires when the extension has actually concluded a video
has no usable subtitles — the settled state behind the "No subtitles here" notice, not the
in-flight guess. Properties: `reason` (`no_tracks` | `attempts_exhausted`), `waited_ms`.
**`subtitle_conflict_detected`** fires with `kind`: `asr_track_mismatch` (the captions being
drawn are not in the language being spoken — the fall-through at
`timedtext-sniffer.content.ts:318`) or `foreign_mutation` (something outside the extension
removed or overrode our subtitle stylesheet or our strip host — the signature of a rival
extension, which is what the cancelled `sniffer-spa-nav` batch turned out to be).

*(**Narrowed by the architecture stage, 2026-08-02 — DD-32.** Two corrections. First,
`asr_track_mismatch` lives in the **`world:MAIN`** sniffer, which has no `browser.*`
messaging and therefore cannot call `track` — it `window.postMessage`s over the existing
transcript channel and the isolated side raises the event. Second, **`foreign_mutation` is
narrowed to the subtitle stylesheet; the strip-host half is not built.** The stylesheet is an
element we own in `document.head` whose presence DD-31 made a pure function of the on/off
flag, so "flag on, element absent" is a clean signal sampled at an existing checkpoint. The
strip host is not: our own re-attach observer already repairs it, and YouTube tears that
subtree down on every ad and every navigation, so the metric would fire constantly and mean
nothing. The discriminator that might work is written down in DD-32 and recorded as deferred
work, to be built against live-suite evidence rather than reasoned into existence.)*

**AC A2.9 — `error_occurred`** fires for real failures, carrying a `code` from a **fixed,
enumerated list** and never a free-text message. The list covers at minimum: the UI failing to
mount at all, YouTube no longer announcing navigation (the canary for the site changing under
us), a save failing, a delete failing, an outbox enqueue failing, a sync pass failing, the
sign-in merge failing, the review player dropping to text-only — **as distinct codes, one per reason**
(`review_player_embed_refused`, `review_player_timeout`, `review_player_relay_unreachable`,
`review_player_offline`, `review_player_error`), not as one code carrying a reason string —
and a backend contract mismatch.
*(Corrected 2026-08-02 by the blind test stage. The criterion said "with its existing reason
string, which is already an enum", and that is impossible as written: `error_occurred` admits
exactly one property, `code`, and `trackError(code)` takes nothing else. The reason string is
also not fully an enum — `player-error-${code}` is built by concatenation. Distinct codes are
what the criterion meant: the reason gets counted, and no free text goes near the wire.)* Free-text and `Error.message`
are forbidden precisely because they carry URLs and card ids today.

---

### Item A3 — disclosure (on the batch branch, not a track)

**AC A3.1 — `docs/store/listing.md` no longer says anything untrue.** Three statements become
false the moment this ships and are corrected at the source: *"No tracking"* and *"nothing
about your browsing leaves your machine except the phrases you deliberately save and the text
you ask us to translate"*; the data-disclosure row *"User activity — No — no analytics of any
kind"*; and the permission table's *"the only remote origin the extension contacts"* — which
stays **true** under the backend-proxy shape and must be checked rather than assumed.

**AC A3.2 — the privacy-policy text is written and handed over.** The policy lives in a
**different repository** (`say-again-privacy-policy`, GitHub Pages) that this batch cannot
reach, so the exact paragraph to publish is written into `docs/store/` and named in the
check-list as a step Lev must do **before** the next store submission. Shipping analytics
without it is a store-policy violation, so this is not deferrable.

**AC A3.3 — the requirement exists in `docs/`, not only in code.** A UN, an SRS section with
its ACs, an FR, an A-xx for the transport shape, and a `DD-xx`: what is collected, what is
never collected, and why the transport goes through our own backend.

**AC A3.4 — `considerations.md` T-18 is corrected.** It records "no external error-reporting
service" as a deliberate trade-off. `error_occurred` partially resolves it, so the entry must
say what is now true instead of quietly contradicting the code.

---

## Public interface, fixed before distribution (§13.4)

The test author writes against this and never reads the implementation (§13.6).

> **AMENDED 2026-08-02, after the adversarial review of A1.** Three changes, all decided by
> the architecture stage on the merits (`DD-32`, commit `2bdca23`), one of them a reversal of
> its own earlier decision. Read these before writing anything against the block below.
>
> 1. **`local:analyticsQueue` has exactly one writer: the background worker.** A content
>    script scrubs, mints the `uuid`, stamps `at`, and sends `runtime.sendMessage` with
>    `{ type: 'analytics/track', event, surface? }`; the worker appends. From the worker,
>    `track()` appends directly — it *is* the writer. `track()`'s and
>    `setAnalyticsSurface()`'s signatures are unchanged, but their **observable behaviour is
>    not**: from a content script or `auth.html`, a `track()` call shows up as a message, not
>    as a storage write. A test asserting "after `track()` the queue contains the event" is
>    valid **only in the worker**.
>    *Why the reversal:* `chrome.storage` has no compare-and-set, and `dropSent` deletes by
>    position — so a page's stale whole-array write can put **up to fifty already-sent events
>    back on disk**, or the worker's truncating write can erase the page's fresh one. Against
>    that, `sendMessage`'s residual is one event lost if the page is destroyed inside the
>    message's flight — and MV3 **wakes the worker to deliver a message**, so eviction cannot
>    lose it. AC A1.6 asks about eviction and still holds; page-teardown survival is a
>    different promise that was never made.
>    *Free consequence:* the session window moves into the worker on the same serialised
>    chain and is driven by the message's shape — a message carrying a `surface` may open a
>    session, one without cannot. "Only a surface-declaring context may start a session"
>    stops being a convention and becomes structural, and the two-tabs race is gone.
> 2. **"At-most-once" was wrong and is struck.** Delivery is **lossy and at-least-once,
>    de-duplicated at the vendor**: lossy by design (queue cap, seven-day age limit,
>    unconfigured backend, vendor rejection) and at-least-once because a lost `204` makes the
>    client resend a batch already accepted — which it *should*, since dropping on an
>    ambiguous answer loses events in the same window. The new `uuid` field is what makes the
>    resend harmless. A deterministic hash of the event was considered and rejected: it would
>    make correctness depend on a canonicalisation staying byte-stable across every future
>    refactor with nothing to signal when it stopped, and it would silently collapse two
>    genuinely distinct identical events in the same millisecond — which in practice means a
>    programmatic double-emission, exactly the bug you want the numbers to reveal.
> 3. **The goodbye URL uses a fragment: `GET /goodbye.html#id=<install id>`.** The page reads
>    `location.hash.slice(1)`. A fragment never appears in the request line, so this is not
>    merely "no access-log copy" — **the install id reaches our server only if the person
>    chooses to answer**, in the body of `POST /a/uninstall`. Someone who opens the page and
>    closes it is never known to us at all. Costs nothing at rollout: the uninstall URL is
>    re-registered at every worker start, so installed copies move themselves.

> **CHANGED BY THE ARCHITECTURE STAGE, 2026-08-02 (DD-32). Four changes, three of them
> to the signatures below — read them before writing a test.**
>
> 1. **`scrubProps` takes the event name and enforces an ALLOWLIST, not a blacklist.**
>    `scrubProps(name, props)`, driven by a new `EVENT_PROPS` table in `shared/` that
>    names every property of every event. A key blacklist catches `phrase_text` and does
>    not catch `phrase`, `text` or `snippet`; AC A1.2 is the criterion "with teeth", and a
>    blacklist is a speed bump. `FORBIDDEN_PROP_KEYS` **stays exported** as a second net
>    over the same ground, plus a `MAX_PROP_CHARS` length cap so a phrase pasted into an
>    allowlisted enum field (`reason`, `translation_lang`) does not survive either.
> 2. **`getInstalledAt()` is added** beside `getInstallId()`, its own bare `local:installedAt`
>    item, minted in the same serialised operation. `days_since_install` (AC A2.7) needs a
>    date and `getInstallId(): Promise<string>` had nowhere to put one. `getInstallId`'s
>    own signature is unchanged.
> 3. **`setAnalyticsSurface(surface)` is added**, and it is load-bearing rather than
>    cosmetic: only a context that has declared a surface may start a session, which is
>    what structurally prevents a background sync failure from opening one (DD-32).
> 4. **AC A1.5 is amended** — see the note under item A1 below. The client always posts to
>    our own origin; "unconfigured" is a backend-only state.

```ts
// packages/shared/src/analytics.ts — one definition site for both sides of the wire
export type AnalyticsEventName =
  | 'session_started'
  | 'phrase_selected' | 'phrase_saved' | 'phrase_replayed'
  | 'review_session_started' | 'review_card_rated'
  | 'review_session_completed' | 'review_session_abandoned'
  | 'subtitles_unavailable' | 'subtitle_conflict_detected'
  | 'error_occurred'

/** Only these may be a property value. No objects, no arrays of objects, no Error. */
export type AnalyticsValue = string | number | boolean | null

export interface AnalyticsEvent {
  name: AnalyticsEventName
  props: Record<string, AnalyticsValue>
  /** Client clock, so an event queued before an eviction still lands at the right time. */
  at: string // ISO
  /**
   * v4, minted at track() time and STORED on the queued event, then forwarded verbatim as
   * PostHog's `uuid`. This is the whole of the de-duplication: a resend after a lost 204
   * carries the identical value because it is the same stored record, so the vendor drops
   * it. The backend validates the shape and mints a replacement if a public caller of
   * `/a/e` supplies junk. *(Added 2026-08-02 by the review of A1 — see the amendment
   * banner below.)*
   */
  uuid: string
}

/** The install id: a v4 UUID and nothing else. */
export const INSTALL_ID_RE: RegExp

// packages/extension/src/lib/storage/install-id-repository.ts
// Its own unversioned `local:` item, `local:installId`. NOT in `local:settings` (that record
// syncs to the cloud profile) and NOT cleared by sign-out.
export function getInstallId(): Promise<string>   // mints on first call, then stable

// packages/extension/src/lib/analytics/track.ts — the ONE seam every call site uses
/**
 * Fire and forget. Never throws, never rejects, never awaits anything the caller needs.
 * Safe from a content script and from the worker.
 *
 * The scrubber is not advisory: a property whose value is not an AnalyticsValue, or whose
 * key is on the forbidden list, is DROPPED before the event leaves the calling context — so
 * AC A1.2 holds even for a caller that tries to send a phrase. Enforcement lives here, not
 * in the discipline of whoever adds the next event.
 */
export function track(name: AnalyticsEventName, props?: Record<string, unknown>): void

// packages/shared/src/analytics.ts — the ALLOWLIST, one home for both sides of the wire.
// Exhaustive: a key not listed for THAT event is dropped, in the client and again on the
// backend. This table is what makes AC A1.2 checkable by reading one file.
export const EVENT_PROPS: Readonly<Record<AnalyticsEventName, readonly string[]>>
export const MAX_PROP_CHARS: number   // 64 — a string value longer than this is dropped
                                      // whatever its key, so a phrase in `reason` dies too

// packages/extension/src/lib/analytics/scrub.ts — pure, therefore testable
export const FORBIDDEN_PROP_KEYS: readonly string[]  // phrase_text, translation, video_title,
                                                     // video_url, video_id, email, user_id, url…
                                                     // the SECOND net, not the first
/** Returns only the safe pairs for THIS event. Never throws. */
export function scrubProps(
  name: AnalyticsEventName,
  props: Record<string, unknown>,
): Record<string, AnalyticsValue>

// packages/extension/src/lib/analytics/session.ts — pure, therefore testable
export const SESSION_IDLE_MS: number  // 30 minutes
/** True when `lastActivityAt` is absent or older than SESSION_IDLE_MS before `now`. */
export function isNewSession(lastActivityAt: number | null, now: number): boolean

// packages/extension/src/lib/analytics/track.ts (same module as `track`)
/**
 * Declares which surface this context is. Called once by each content-script container
 * at mount. ONLY a context that has declared a surface may start a session — a worker
 * has none, which is what stops a background sync failure opening one.
 */
export function setAnalyticsSurface(surface: 'watch' | 'dashboard'): void

// packages/extension/src/lib/storage/install-id-repository.ts (same module)
// Its own bare `local:installedAt`, minted in the same serialised operation as the id.
export function getInstalledAt(): Promise<number>  // epoch ms

// packages/extension/src/lib/analytics/error-codes.ts
export type AnalyticsErrorCode =
  | 'ui_mount_failed' | 'navigation_watchdog_fired' | 'save_failed' | 'delete_failed'
  | 'outbox_enqueue_failed' | 'sync_pass_failed' | 'merge_failed'
  | 'review_player_unavailable' | 'backend_contract_mismatch' | 'enabled_flag_read_failed'
export const ANALYTICS_ERROR_CODES: readonly AnalyticsErrorCode[]

// packages/backend — the ingest route, on the origin already in host_permissions
// POST /a/e   body: { install_id: string, events: AnalyticsEvent[] }
//   → 204 on success, and 204 ALSO when analytics is unconfigured: the client must not be
//     able to tell, and must not retry into a hole. Never 4xx for an unknown event name —
//     an older client must not start erroring because the server moved on.
//   Unauthenticated by design: it carries no account data, so requiring a token would
//   attach an identity to something meant not to have one.
// GET  /goodbye.html#id=<install id>   the uninstall page, its own CSP. FRAGMENT, not query —
//   a fragment is never sent to the server, so the id reaches us only if the person answers.
// POST /a/uninstall  body: { install_id: string, reason: string }  → 204
```

## Out and back

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `story/analytics-transport` | 2026-08-02 — implementation done; typecheck green, **1201 unit tests / 0 failed**, **233 e2e / 0 failed**, built manifest byte-identical to `main` on permissions and hosts. | 2026-08-02, from the blind test stage | **Two defects, each with a failing test already on the branch.** (1) `track` never calls `isAnalyticsEventName`, although `shared` exports it — the closed union is enforced only by TypeScript, which is gone at runtime, so a typo'd event name is queued, occupies one of the 200 slots and **evicts a real event** when the queue is full. DD-32 promises the seam "takes nothing else"; the code did not. (2) `analytics-queue-repository.append` spreads the stored value without checking it is an array, and spreading a **string** yields its letters — a corrupt record becomes `['a','b','c',{event}]`, the backend rejects the whole batch as a permanent 4xx, and the real event is dropped with the garbage. No criterion demanded (2); ruled in anyway, because the e2e harness seeds raw keys and a defect our own rig can trigger is not hypothetical. **Both fixed at `dc9c569`**, the committed tests green and unweakened; `pnpm -r test` **1428 passed / 0 failed**; manifest still identical to `main`. The four unguessable names got comments rather than renames, and the error budget's real shape became `T-69`. |
| `story/analytics-events` | 2026-08-02 — implementation, blind tests, e2e, adversarial review; merged, returned three times, merged again | 3 × | (1) Four criteria the blind test stage proved unwritable as stated: `phrase_saved` was provable by nothing in a Vue container, the review player's reason string was impossible, `days_overdue` and `cards_rated` were undefined. (2) Its own review: the page could choose **how often** a subtitle conflict was counted, and `deck_same_video` counted the press rather than the replay. (3) The coverage map had no rows for the eleven events at all. |
| `fix/dangling-ac-citations` | 2026-08-03 — cut after the integration review; the batch's own acceptance ids were cited 219 times in code that outlives the journal | 1 × | The guard built to stop it recurring reported **clean over 131 violations** — it required a space where earlier batches used a hyphen, read one line at a time where a comment wrapped, expected a digit where a placeholder stood, and did not model the form that names an item without saying `AC`. |

**Batch-level runs, once for the whole batch (§13.2):** typecheck green in all three packages;
`pnpm -r test` **1564 passed / 0 failed** (extension 1195, backend 329, shared 40); the full e2e
suite **245 passed / 0 failed** on a quiet machine, with `DW-89`'s load flake and `DW-94`'s
same-worktree collision both diagnosed rather than tolerated; the live-YouTube suite **4 passed,
0 failed, 0 inconclusive** on its second run (the first had two inconclusives where YouTube
would not start playback — the harness's honest third answer, not a failure); the built
`manifest.json` byte-identical to `main`'s on permissions and hosts; `journal-local-ids`,
`batches check` and `sprint-index --check` all green. The **card-limit atomicity probe was not
run and is not required**: this batch touches no limit-enforcement path.

### A process finding, recorded because it is about this batch's own method

**The §13.4 interface was fixed incompletely, and the blind test stage is what proved it.**
Six modules had to be covered; only three had a published signature. `analytics-queue-repository`,
`analytics-session-repository` and `drain` were never written into the interface block — yet
they are where "bounded at 200" and "batches of 50" actually live. The test author could not
write against nothing, and resorted to extracting export *declarations* with `grep` (no bodies),
then said so plainly rather than quietly reading the code. That is the right behaviour and the
wrong situation: §13.4 exists so this cannot happen, and the orchestrator — me — published an
interface that stopped at the seam the *callers* use instead of covering every module the test
stage was told to cover.

Two names inside those modules also read backwards, which cost real time: **`dropSent(count)`
resolves to how many are LEFT, not how many went** (and that value arms the retry alarm, so
reading it the obvious way would re-arm forever on an empty queue), and **`takeBatch` is a peek,
not a take** — events stay until `dropSent`, which is what AC A1.6 requires but is unguessable
from the name. Both are getting comments rather than renames, because the tests are already
written against them.

### Two things A1 settled that A2 must obey

Both are consequences of the implementation, recorded here because A2's author will otherwise
reach for the obvious thing and be wrong.

1. **`review_session_completed` has no `tally` object.** `AnalyticsValue` admits no objects, so
   the four-way breakdown is **flattened**: `tally_again`, `tally_hard`, `tally_good`,
   `tally_easy`, alongside `cards_rated`. AC A2.6 says "the four-way `tally`" and an author
   could reasonably send `{ tally: {...} }` — it would be dropped in full.
2. **A value outside a declared enum is dropped even though its key is allowlisted.** The
   allowlist is a per-property *spec*, not a name list: `scrubProps('phrase_selected',
   { source: 'evil' })` returns `{}`, not `{ source: 'evil' }`. So `source`, `surface`,
   `rating`, `reason`, `kind`, `code` and `translation_lang` must use exactly the vocabularies
   the acceptance criteria name. The published `EVENT_PROPS` signature is unchanged — the spec
   is the single definition site and `EVENT_PROPS` is derived from it.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry. The first four were answered by
Lev at intake and are recorded so the record is complete.

| Question | Option taken |
|---|---|
| The PostHog project key. | **Answered:** Lev creates the project and hands over the key. Under the backend-proxy shape it goes into the **backend** environment, not the extension — so it is never inside a bundle anyone can unzip. |
| Three ratings as asked, or the four the code has? | **Answered:** four (`again`/`hard`/`good`/`easy`). |
| An opt-out toggle in settings? | **Answered:** not in this batch; disclosure in the privacy policy instead. |
| Where the goodbye page is hosted. | **Answered:** our own backend, beside the review relay. |
| **What did "subtitle conflict" mean?** The code has no such concept, and two different real things could be meant. | Both, behind one event with a `kind`: `asr_track_mismatch` (the captions on screen are not the language being spoken) and `foreign_mutation` (something outside the extension removed or overrode our subtitle stylesheet — the fingerprint of a rival extension, which is what the cancelled `sniffer-spa-nav` batch turned out to be). Covering both costs little; guessing wrong costs the whole signal. |
| **Should `error_occurred` carry the error message?** | No — a fixed list of codes only. Today's error text carries card ids and URLs (`retry-pending.ts:112` logs a card id; `fetch` errors carry URLs), so a free-text field is the most likely way user content leaks. The cost is real: a code says *what* broke, not *why*, so a new failure mode needs a new code and a release. |
| **`session_started` had no definition.** The extension remounts on every video change, so the obvious place fires ten times an evening. | A rolling 30-minute idle window, the convention analytics tools use themselves: a new session only when the last activity was over 30 minutes ago. |
| **A session opens on the first *action*, not on opening a page.** Someone who watches ten videos with the strip on and touches nothing produces **zero** sessions. | Taken deliberately: "a session" now means "a period in which the person used SayAgain", not "a page load". For retention that is arguably the truer number — but it is the number Lev will read, so it is his. The alternative is a twelfth event, which is a change to a closed union and to a written privacy policy. Recorded as `DW-95`. |
| **Anonymous events (`$process_person_profile: false`) cannot be used in cohorts or Lifecycle insights, and have no person properties.** "Retention" was one of the four groups asked for. | Kept anonymous — it is what `AC-103` promises and what the published policy says. The design already compensates in one direction: `days_since_install` rides **on the event**, so cohorting by install age is a property filter rather than a cohort. Before relying on a retention number, open the real project and see what the insight actually gives on anonymous events. |
| **Step 12 of the rollout has a silent failure mode.** A wrong or expired `POSTHOG_API_KEY` looks exactly like a right one — `204`, no error, nothing visible, and zero events. Same for a US project against an EU host, and for a forgotten `POSTHOG_ENVIRONMENT=prod` (production dashboards then read zero). | Nothing can raise an alarm about this by construction: the client must not be able to tell whether analytics is configured. The only check is looking. Do step 12 in the written order — region, billing cap, then the three variables — and look at the project once on the first day. |
| **Which PostHog region — EU or US?** (architecture stage, DD-32.) This is not a technical preference: the privacy policy has to name the country the data goes to, so the answer is published text. | **EU** (`POSTHOG_HOST=https://eu.i.posthog.com`). It must match the project Lev actually creates — a project in the US region with an EU host in our env simply fails to ingest. The privacy-policy paragraph (AC A3.2) is written against EU and needs one word changed if he picks US. |
| **A billing / event cap on the PostHog project.** (Money.) `POST /a/e` and `POST /a/uninstall` are public and unauthenticated by design, so a determined caller can forge install ids and burn our event quota. Code cannot set a cap. | The design assumes one exists and says so in DD-32's risk list. Lev sets it in the PostHog project settings; nothing here blocks on it, but without it the endpoint's worst case is a bill rather than a shrug. |
| **The goodbye page opens on uninstall even when analytics is unconfigured.** (User-visible.) The extension cannot know whether the backend has a key, so it either always sets the uninstall URL or never does. | **Always.** It is a courtesy page that thanks the person, not an analytics surface; when analytics is unconfigured the answer is accepted and discarded. The alternative is no page at all. |
| **The wording of the one uninstall question and its answers.** (User-visible.) It is a closed list on purpose — there is no free-text box anywhere on that route, which is what makes it structurally unable to receive user content. | Drafted as: *"Sorry to see you go — what made you remove SayAgain?"* with **five** answers: didn't use it enough · it didn't work properly · found something better · too expensive · something else. Lev may reword freely; adding a text box is the one change that would break AC A1.2 and must not be made without revisiting DD-32. |
| **`docs/store/listing.md`'s "User activity" row must flip from No to Yes.** (Store-facing text, and the store re-reviews it.) | **Yes**, with the explanation *"anonymous product analytics: which features are used and when, tied to a random per-install id, never to an account and never carrying page content."* Over-disclosing is never a violation; under-disclosing is grounds for takedown. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

All of these are written up in full in `deferred-work.md` and `considerations.md`; the reasons
below are the short form. **None is in an acceptance criterion**, none leaves a user on a
broken path, and none touches security or money (§13.8).

| Item | Why it was deferred |
|---|---|
| **`DW-95` — a person who only watches produces no events at all.** Someone who reads along with the strip every evening and never selects, saves or reviews raises nothing, so no session opens, and retention shows them as having left. | It is a decision about **what to collect**, not a defect: there is no "the extension mounted" event, deliberately. Adding one is Lev's call and it would need a line in a privacy policy that is already written. |
| **`DW-96` — hitting the free card limit is counted nowhere.** No event, no error, and `deck_size_after` exists only on *successful* saves — so one polite bounce and forty in a week are indistinguishable. | Same shape: the product behaves correctly, the number simply does not exist. For a paid-tier product this is the number that decides where the ceiling belongs, so it is Lev's to ask for. |
| **`DW-69` (narrowed) — the language pair is half-built.** `translation_lang` says what people translate *into*; nothing says which subtitle language they watch. | Lev's own 28 July entry called this the highest-value, lowest-risk item on the list — and his 2 August list did not include it. Half of it fell out of `phrase_saved` anyway. The other half is one enum property; adding it after the policy text is written is his call. |
| `DW-90` — nothing automated proves that *uninstalling* opens the goodbye page. | Playwright cannot uninstall an extension, and `chrome.runtime` has no getter for the registered URL. Both sides are now covered — the registration by a unit test, the page by e2e — the browser's hop between them is a manual step. |
| `DW-91` — one caption selection may cost up to three translation requests. | Found by measurement, and part of it is certainly the harness re-dragging. The first step is a measurement, not a change — and it matters more now, because a single broken translation would be counted three times. |
| `DW-92` — a rating landing after the session is closed counts one session as both abandoned and completed. | The window is about twenty milliseconds, and the fix also repairs a pre-existing product defect (the summary appearing after close), so it changes behaviour rather than instrumentation and wants its own review-session run. |
| `DW-93` — `guard-git.test.mjs` has been red all batch. | Its expectations assume the main worktree sits on `main`; batch delivery put the batch branch there. The guard is right and its test encodes a world that no longer exists. Pre-existing, outside this batch. |
| `DW-94` — two agents cannot run the e2e suite in one worktree. | One hard-coded port and one output directory. It cost hours in this batch and its failures look exactly like product breakage. Harness work, not product. |
| `DW-97` / `DW-98` — `guard-secrets.mjs` has no test; `runtime.onMessage` does not check its sender. | The first is this batch's own guard and §12.1 asks for it; the second is pre-existing for every message type and cannot leak (the door re-scrubs), only spam. |
| `T-67` — `foreign_mutation` watches only the subtitle stylesheet; the strip-host half is not built. | Our caption host already re-attaches under its own observer and YouTube tears that subtree down on every ad, so "our host went missing" is overwhelmingly YouTube being YouTube. Needs live evidence before it can be told apart. |
| `T-68` / `T-69` / `T-70` — every number is a floor; a repeating failure stops being counted after three; de-duplication is the vendor's, with no receipt of our own. | Three honest limits of what the numbers mean, written down rather than discovered. `T-69` is the one to read: in a long-lived tab, "failed two hundred times" and "failed three times and stopped" are the same three events. |
| **A guard that reports zero should have to prove it can report one.** The batch's own journal-id guard certified 131 violations as clean, because it was only ever tested against a tree its author had just cleaned. | Recommended by the agent who wrote it, after watching it fail. It generalises past this script and past this batch, so it belongs to the process rather than to the item — and this batch's fence has already been stretched three times. |
