# E2E coverage map
**Updated:** 2026-08-14

What each e2e test covers, grouped by spec file and mapped to the MVP story it
exercises. Run all with `pnpm --filter @say-again/extension e2e` (build first, or
use `e2e:build`). See `README.md` for how the harness loads the extension.

All tests drive the **built extension** loaded into a real Chromium against a
**local YouTube snapshot** (`pages/*.html`) served via route interception — no
live YouTube. Storage assertions read/seed `chrome.storage.local` through the
extension's service worker (in place of manual DevTools inspection).

**Every spec below runs on Chromium and only on Chromium.** Firefox has its own,
far smaller harness (`firefox/`), and what it does and does not cover is stated
in its own section near the bottom of this file — including, outright, that **no
Firefox test seeds state**, and why that is a property of the engine rather than
a gap someone forgot to fill.

Backend calls hit a **fake backend** (`fake-backend/server.mjs`) that Playwright
starts automatically (`webServer` in the config) on **this worktree's own e2e port**
— the port the **e2e** build (`--mode e2e`, loaded from `.output/chrome-mv3-e2e`) is
built to call, printed on the run's first line. It is the primary clone's `:3100` or,
in a linked worktree, a stable number in `3101–3190`: deliberately never `:3000`, so a
real dev backend and this harness run at the same time, and never another worktree's,
so two tracks cannot corrupt each other (`README.md` → *When a run refuses to start*,
`dd.md` DD-37). It returns scripted responses; tests configure it per-case with
`configureBackend(request, …)` and it's reset before every test. No
Supabase/Google/Stripe, no manual launch — one command.

The fake is deliberately **as strict as the real backend and never softer** (`dd.md`
DD-11): `POST /translate` refuses a non-`application/json` body with the real route's
`400 validation_failed` and counts it as `translateBadMediaType` rather than `translate`,
and `OPTIONS` is answered on every path with the real CORS middleware's headers and origin
reflection. Neither is scriptable through `configureBackend` — a switch is how the fake
would quietly go soft again, and a soft fake means a green suite over a shipped
regression. Those two rules have their own spec: `fake-backend-contract.spec.ts`, below.

**Request bodies are capped here too, as of DD-41** — and until then they were not capped
at all, which is exactly how `DW-147` stayed invisible: the 60-card merge test below passed
against a fake that would take any payload, while the real service refused the same request
and the failed merge then let the sign-in hydrate delete the user's local cards. The fake
now mirrors the real shape: one **16 KB** global cap before routing, with `/cards/bulk`
exempted by exact path and carrying its own **`MAX_BULK_BODY_BYTES`** bound, both answering
`400 validation_failed` like the real routes. `/__test/*` is outside the cap — it is the
harness's control plane, not the product's API, so seeding sixty cloud cards is not a client
sending an over-cap request. One check is deliberately **stricter** than the real backend,
which is the one direction allowed: a `/cards/bulk` body above **`BULK_CHUNK_BUDGET_BYTES`**
is refused because the client promised never to build one, so that refusal can only ever
catch a client regression. The count cap `MAX_BULK_CARDS` is enforced too — a separate cap
in a separate unit, and neither byte cap implies it, since `CardSchema` limits no string's
length. All three numbers are imported from `@say-again/shared` rather than copied.

**Those caps are pinned by specs now**, which is what makes the paragraph above a claim
rather than a hope: `fake-backend-contract.spec.ts` asserts every one of them (an ordinary
route still refused over the global cap, the bulk route exempt from it, each bulk bound
refusing with `400 validation_failed`, and `/__test/*` deliberately outside all of it), and
`bulk-upload-capacity.spec.ts` drives the whole DW-147 story through the browser — a real
sign-in carrying a hundred realistically-sized cards, and a refused upload after which the
user must still have their cards. The numbers are **read from the running fake** through
`GET /__test/limits` rather than copied into the specs: `@say-again/shared` is ESM-only and
Playwright loads specs through CommonJS, so a direct import fails the file at load time —
and reading the server's own numbers is the better answer anyway, because a cap that moves
moves the assertions with it.

## Shared helpers (`helpers.ts`)

| Helper | What it does |
|---|---|
| `storageGetAll` / `storageSet` / `storageClear` | Read / write / clear `chrome.storage.local` via the service worker. |
| `resetBackend` / `configureBackend` / `backendState` | The fake backend's control API from a spec: restore defaults, shallow-merge a scenario (`{ translate: { mode: 'unavailable' } }`), and read back `{ counts, received, cardIds, cards, cardsGetHeld }` for assertions. `resetBackend` runs automatically before every test. |
| `releaseHeldCards` | Let go of every `GET /cards` the backend is holding open (`configureBackend(request, { cardsGet: { mode: 'hold' } })`) and put the route back to answering. Returns `{ released, at }` — `at` on the SAME clock as `received.cardsGetAt`, which is what makes "the next fetch arrived N ms later" a measurement rather than a guess. The pair is the only way to stage a user action **inside** a sync pass's network round trip (DW-51 — see `hydration-chase.spec.ts`). |
| `seedSignedIn` | Seed a session straight into storage (`auth-session` + `profile-cache`) so a spec starts signed in — `{ pro: true }` gives `subscription_status: 'active'` and no card limit — without driving a real auth flow. |
| `seedCards(makeCard/makeCards)` | Seed `local:cards` (+ `cards$` **v2**) before the page mounts, so the store hydrates from them. The version MUST track `CARDS_SCHEMA_VERSION` — left behind, every seeded spec would run the storage migration over its own fixture. Seeds carry the five `srs_*` fields and `phrase_end_seconds`; a card is due at its own `created_at` unless `srs_due_at` is overridden. **`makeCard` mints a real uuid — `00000000-0000-4000-8000-<i>` — and it has to.** `listCards` validates `GET /cards` against `CardSchema`, whose `id` is `z.uuid()`, and one bad id makes the whole list a contract mismatch, so the sync pass skips hydration in silence; on disk nothing validates anything, so the failure never surfaces and the spec goes green having hydrated nothing. The ids used to be `seed-0001`, which is how that went unnoticed across a whole file (see the note under Story 12.3). A spec that overrides `id` by hand must spell a real uuid itself. |
| `makeDueCards(n, minutesAgo)` | N cards all due in the past, with ascending save dates — the shape a review spec wants (Epic 12). |
| `makeRealisticCard` / `makeRealisticCards(n)` | The same card at the size a real one is (~700–900 bytes): a genuine YouTube title, a phrase the length a caption line actually is, and a translation. **The translation is Cyrillic on purpose** — the caps are written in BYTES, and a Russian caption is roughly two bytes per character on the wire, so an all-ASCII fixture would understate a real payload by a third and the harness would be back to proving nothing. This is where the "realistic" in DW-147's acceptance is pinned; `makeCard`'s deliberate tininess (`seeded phrase 3`, a two-word title) is exactly how a hundred cards used to fit in a couple of kilobytes and no body cap ever noticed them. |
| `jsonByteLength` | A value's size as JSON in **bytes** — not `JSON.stringify(x).length`, which counts UTF-16 units and reports a Cyrillic translation at half its wire size. |
| `backendLimits` | The caps the fake enforces, read from `GET /__test/limits`: `globalMaxBodyBytes`, `maxBulkBodyBytes`, `bulkChunkBudgetBytes`, `maxBulkCards`. Read rather than imported because `@say-again/shared` is ESM-only and Playwright loads specs through CommonJS — a direct import throws at load time, before a single test runs. The fake imports them from `shared`'s one definition site, so a spec reading this is one hop from the real contract and can never carry a stale copy of it. |
| `readUploadPendingUserIds` | The accounts whose card upload is known to be outstanding — `local:upload-pending-user-ids` (DD-41), a bare unversioned list like `merged-user-ids` beside it. Non-empty means the sign-in bulk did not finish, so `runSyncPass` must refuse to hydrate — which is how a spec proves the guard is **armed** instead of inferring it from something not having happened. Note it is up during a perfectly healthy upload too, so it is a claim about DATA SAFETY and never about anything being wrong. The separate `local:upload-failed-user-ids` beside it is the one that means an attempt was actually refused, and it is what the panel footer reads. |
| `seedSettings` | Seed `local:settings` (+ `settings$` **v2**). Setting `native_language` makes a selection open the capture popup directly instead of the first-run language window (Story 6.3). |
| `seedUiState` | Seed `local:ui` (+ `ui$` **v6**) at the CURRENT shape — `deck_open` is the ONE shared open state for both surfaces (DD-30). Defaults put a RETURNING user on screen (hint retired, language prompt done) so no onboarding overlay sits on top of what the spec is looking at. The version MUST track `UI_STATE_SCHEMA_VERSION`, same trap as `seedCards`. |
| `seedLegacyUiStateV5` | Seed the **pre-upgrade** `local:ui` — two separate open flags (`cards_panel_open` / `dashboard_open`) — and leave `ui$` at **v5** so the real WXT migration chain runs on the extension's first read (DD-30). The only helper that seeds a stale version deliberately; do not fix it forward. |
| `readUiState` / `readUiStateVersion` | Read back the persisted `local:ui` record and its `ui$` version metadata — the latter is how a spec proves a migration ran to completion rather than being swallowed. |
| `readCards` | Read the persisted cards array. |
| `dragSelectCaption` | Select the whole caption line via a real mouse **drag** (a native triple-click flakily selects one word). No readiness wait — used by the no-language first-run tests, where the selection opens the language window, not the popup. Waits for the `say-again-ui` host to be **attached** (the app-mounted signal — the host has no reliable visible box now that the sidebar is gone). |
| `selectCaption` | `dragSelectCaption` + wait for the capture popup ("Play again"). Needs a native language set (else the first no-language selection opens the first-run window instead). |
| `seedExtensionEnabled` | Write the raw `extensionEnabled` key (a **bare boolean, no `$` companion** — the item is deliberately unversioned, DD-31) through the service worker. It is both the "seed the state before the page opens" helper and the way a spec **presses the toolbar button**: the flag is the only thing a click is specified to do, and driving it is the honest substitute for chrome Playwright cannot click (see the toolbar-toggle section). |
| `readExtensionEnabled` | Read the raw flag back. `undefined` = nothing has ever written it, which is the fresh-install state and the only one in which "on by default" is genuinely under test. |
| `readActionState` | Read the toolbar indicator out of the browser via the service worker: `{ badge, title }` from `chrome.action.getBadgeText({})` / `getTitle({})` — real extension APIs, so AC-99's state is machine-checked even though its pixels are not. Called with `{}` (no tabId) on purpose: one switch for the whole profile means the GLOBAL indicator has to move. |
| `simulateYtNavigate` | Drive a real in-page (SPA) navigation: `history.pushState` + a `yt-navigate-finish` `CustomEvent` dispatched from the page's main world — what YouTube itself does (DD-22). |
| `simulateUrlChangeOnly` | Change the URL **without** announcing it: YouTube's same-video hydration churn, and the shape of a YouTube that stopped firing the event. Routed by the URL watchdog only. |
| `WATCHDOG_ROUTE_TIMEOUT_MS` / `WATCHDOG_ELAPSED_MS` | Ceiling for asserting the watchdog *did* route (8 s), and a fixed wait after which it definitely *would have* (3.8 s = 1 s poll + 2 s grace + margin) for proving a non-event. |
| `readAnalyticsQueue` | Read `local:analyticsQueue` off disk (its own **bare, unversioned** array item — no `$` companion, DD-32). This is how a spec proves an event was **persisted before anything was sent** (AC-106) and how it proves an outage kept events instead of losing them. |
| `seedAnalyticsQueue` / `makeAnalyticsEvent` | Plant `{ name, props, at }` events straight into that queue, so a transport test has events under its own control. A planted event carries **no `uuid`** and (by the spec's own `SEED_MARK` convention) a property value no real capture produces, which is how the transport tests tell theirs apart from the ones a capture legitimately raises. See the analytics section. |
| `readInstallId` / `INSTALL_ID_RE` | The anonymous id as stored (`local:installId`, another bare unversioned scalar) and the "v4 UUID and nothing else" pattern from the batch's public interface. `undefined` means it has not been minted — minting is lazy, so a spec polls rather than assuming. |
| `analyticsRequests` / `forwardedAnalytics` / `uninstallAnswers` | The fake backend's three analytics readers: every `POST /a/e` body **verbatim as the extension sent it** (nothing is normalised on the way in, so a "no phrase ever leaves" assertion is looking at the wire), every event a *configured* backend would have forwarded with its own `environment` stamped on, and every `POST /a/uninstall` body. |
| `goodbyeRequestLines` | The **request line** of every `GET /goodbye.html` — path and query exactly as the browser sent it. The install id lives in the URL **fragment**, and a fragment never leaves the browser, so this list is the only place that claim is observable: it must never contain an id, whatever the address bar says (DD-32, AC-108). |
| `postAnalyticsBatch` / `BACKEND_ORIGIN` | POST straight at the ingest route with no extension in the picture (for the cases about what the ENDPOINT does with a body), and the fake backend's origin — which has to leave the module because the goodbye page is a real page a spec navigates a real tab to. |

## Fixtures (`pages/`)

| File | Shape | Used for |
|---|---|---|
| `youtube-watch.html` | No player element | Degraded state (no captions/player). |
| `youtube-watch-player.html` | `#movie_player` + `<video>` + one caption line, plus an empty `ytInitialPlayerResponse` (a positive "zero tracks", DW-71) | The main capture/replay/save fixture. The empty player response keeps the DW-71 placeholder out of specs that are about capture, not about it. |
| `youtube-watch-player-novideo.html` | `#movie_player` + caption, **no** `<video>` | Replay-failure path (seek finds no video). |
| `youtube-watch-player-playing.html` | Player + caption + a `<video>` playing a live canvas MediaStream | Hover-to-pause behavior (real, shared paused state). |
| `youtube-watch-xss.html` | Player + caption with `< > & "` | Verbatim storage / literal rendering. |
| `youtube-watch-player-cards.html` | Sized (854×480, `position:relative`) player + caption + a bottom control bar (`.ytp-chrome-bottom` → `.ytp-right-controls`), plus an empty `ytInitialPlayerResponse` (a positive "zero tracks", DW-71) | Redesign Cards button injection + slide-in panel (5.2 / 5.3); the sized player drives the responsive wide/narrow placement. The workhorse snapshot — ~20 specs use it, which is why it declares the zero rather than shimmering through all of them. |
| `youtube-watch-player-nosubs.html` | Player + `<video>`, **no** caption line / timedtext, and an `ytInitialPlayerResponse` with **no `captions` key** (a positive "zero tracks") | The "No subtitles here" player banner — the video that genuinely has no captions, where that sentence is true. The positive zero is load-bearing since DW-71: an *unknown* count shimmers instead, so without it this fixture would only reach the notice at exhaustion. |
| `youtube-watch-player-hascaptions.html` | Same as `-nosubs` but a document_start `ytInitialPlayerResponse` declaring two caption tracks for `SMOKE_TEST`; the player exposes **no** caption JS API, so auto-enable exhausts in ~6 s | DW-71: the video that HAS subtitles and still gets no transcript → the shimmering skeleton, and its fallback to the notice once we stop trying (`subtitle-skeleton.spec.ts`). |
| `youtube-watch-player-unknown-captions.html` | Sized player + `<video>` and **no** `ytInitialPlayerResponse` at all — the sniffer polls and never answers, so the track count stays UNKNOWN | DW-71's third answer: unknown ≠ none, so it shimmers rather than accusing, then reaches the notice on exhaustion. Kept as its own fixture so the ~6 s wait lives only in the spec that is about it. |
| `youtube-watch-player-multiaudio.html` | Player + a **scriptable mock** of the caption/audio JS API (`getOption`/`setOption`/`getAudioTrack`), reading its scenario from `window.__SA_E2E` and recording the selected track into `window.__saSelectedTrack` | Auto-enable ASR track selection by audio-track language (`auto-captions.spec.ts`). |
| `youtube-home.html` | The home feed: masthead + a video grid, **no** player and no caption line | The no-video (dashboard) surface — the right-edge tab + the deck (`dashboard.spec.ts`, and the "review from the dashboard" / "moving between no-video pages" cases). Opened via the `openHome` fixture, which routes `https://www.youtube.com/` and `/?**`. |
| `youtube-watch-delayed.html` | **No** `#movie_player` + a subresource (`e2e-hang.png`) the spec leaves pending so `document.readyState` stays `interactive` | Mount-readiness boundary (`settle.spec.ts`): makes "extension appears before YouTube settled" observable — nothing may mount until the spec injects a player or the 5 s hard timeout fires. Navigate with `waitUntil:'domcontentloaded'`. |

## Coverage by story

### Story 1.1 — mounting & isolation — `smoke.spec.ts`, `navigation.spec.ts`
| Test | Verifies |
|---|---|
| smoke › mounts the shadow-root overlay | Extension loads, content script injects on a watch URL, `say-again-ui` host mounts. |
| smoke › shows the degraded banner when the player is absent | Real adapter reports "no player" → "Subtitles not detected." banner. |
| navigation › mounts exactly one overlay (no stacking) | Exactly one `say-again-ui` after load and after reload. |
| navigation › UI is isolated in a shadow root | Host has an (open) `shadowRoot`; the only page-`<head>` SayAgain style is the intended subtitle-selectable rule → component CSS can't leak. |
| navigation › re-initializes on navigation to another video | After a full nav to another `/watch`, one overlay and capture still works. |

### Story 1.2 — capture & dismiss — `capture.spec.ts`, `dismiss.spec.ts`
| Test | Verifies |
|---|---|
| capture › selecting a caption line shows the capture popup with that text | A native **drag**-select over the caption — deliberately not a triple-click, which flakily selects a single word headless → the capture popup shows the selected phrase + Play/Save. |
| dismiss › Escape clears the card | `Escape` → card gone. |
| dismiss › clicking outside the card clears it | Click on the page outside our shadow UI → card gone. |

### Story 1.3 — replay — `replay.spec.ts`
| Test | Verifies |
|---|---|
| replay › Play keeps the card open and shows no error when the player is present | Play (with `<video>` present) leaves the card open, no error; repeated Play too. |
| replay › Play shows a non-blocking error when the player video is missing | No `<video>` → "Couldn't replay — player not found."; card stays open. |
| replay › Play seeks the video to the fallback timestamp (no transcript) | With no transcript, `video.currentTime` becomes `capture time − 0.75` (fallback head-start). |
| replay › Play seeks to the spoken time from the transcript (timedtext) | A posted `sayagain-sniffer` transcript body → `video.currentTime` = spoken time − 0.3 (proves the json3 timing pipeline end-to-end). |

### Story 1.4 — save to local storage — `save.spec.ts`
| Test | Verifies |
|---|---|
| save › Save writes a full card record | Persisted `local:cards` record has phrase/platform/video_id/title/url/id/created_at. |
| save › Save shows a brief on-screen confirmation | **KI-1 FIXED (Story 6.1)**: the PlayerBanner 'saved' notice ("Saved!") paints after a Save — the `bannerSaved` flag lives outside the clearSelection reset that used to swallow it. |
| save › a saved card survives a page reload | The persisted count survives the reload (durability); the card's re-render is covered by cards-panel.spec. |
| save › a card saved on another video records that video id | Two saves on different `?v=` → two distinct `video_id`s. |
| save › dangerous characters are stored verbatim and rendered as text | `< > & "` stored EXACTLY (verbatim). The literal-text render is covered by cards-panel.spec "dangerous characters … render as literal text". |

### Story 1.5 — card list & interactions — `cards-panel.spec.ts`
The legacy `sidebar.spec.ts` was **retired with the sidebar (T-56, 2026-07-22)**; its
list/empty/delete/filter/cross-video-nav/open-state-persist/XSS-render coverage now lives
in `cards-panel.spec.ts` (see "Stories 5.2 / 5.3" below).

### Story 1.6 — settings & hover behavior — `settings-window.spec.ts`, `hover.spec.ts`
The legacy `settings.spec.ts` was retired with the sidebar; the fresh-install hover-ON
default + toggle-OFF-persist-across-reload coverage moved to `settings-window.spec.ts`.
| Test | Verifies |
|---|---|
| hover › hovering a caption pauses the video, leaving resumes it (toggle ON) | With hover ON, mouseover the caption pauses the (playing) video; leaving resumes it. |
| hover › hovering does NOT pause when the toggle is OFF | With hover OFF, hovering the caption leaves the video playing. |
| hover › an open first-run language window keeps the video paused after the cursor leaves the caption (2.6 / 6.3) | The open first-run language window is a second "keep paused" source; closing it resumes playback. |
| hover › opening the capture card pauses the video even when pause-on-hover is OFF | Redesign fix #3: with hover OFF the video plays through the selection, but the open capture popup forces the pause anyway (so the grabbed frame can be read); Escape dismisses the card and playback resumes. |

### Story 1.7 — card limit & enforcement — `limit.spec.ts`
Retired the legacy sidebar coupling (T-56): the steady-state footer count/limit wording is
covered by `cards-panel.spec.ts`; here are the reactive-on-delete + capture-popup paths.
| Test | Verifies |
|---|---|
| limit › the footer count updates immediately on delete | Open the panel + inject a transcript → footer "3/100 cards"; delete a card → "2/100 cards" on the spot. |
| limit › Save is blocked at 100 cards — no new write | At the cap the capture popup relabels Save "Limit reached" (disabled) + "You've saved 100 cards"; Play again stays enabled; no 101st card written. |
| limit › deleting one card re-enables Save | Delete a card via the panel (→ 99), then a fresh capture + Save brings it back to 100. |

## Notes on media

`hover.spec.ts` and the two replay-seek tests use real media behavior:
- A **source-less `<video>` still holds an assigned `currentTime`** (HTML default
  playback position), so replay seek is asserted without any media file.
- `play()` on a source-less `<video>` **never settles** (don't `await` it) and
  its `paused` state isn't meaningful — so hover-to-pause uses a `<video>` fed by
  a live **canvas `captureStream()`**, whose native paused/play state is real and
  shared with the extension's isolated world. The context launches with
  `--autoplay-policy=no-user-gesture-required` so it starts playing.

### Story 2.2 — translation on the phrase card — `translation.spec.ts`
| Test | Verifies |
|---|---|
| translation › a captured phrase shows its translation | With a native language set, capturing a phrase fetches `/translate` (fake backend) and the card shows the translation. |
| translation › a backend 503 shows "Translation unavailable" and does not block Save | Fake backend 503 → the card shows the non-blocking "Translation unavailable" affordance; Save still works. |
| translation › saving after the translation loads stores it as done | Save after the translation arrives → stored card has `translation` + `translation_status: done`. |
| translation › saving while the translation is still loading stores it as pending | Save during a delayed translation → stored card is `pending`, `translation: null`, save-time `translation_lang` recorded. |

### Story 6.3 — first-run language window & choose-language recovery — `firstrun.spec.ts`
Replaces the MVP Story 2.4 prompt. No native language seeded → the FIRST no-language
capture opens the "Choose your language" window over the video instead of translating.
| Test | Verifies |
|---|---|
| firstrun › opens on the first no-language capture and sends no translation request | The window shows INSTEAD of the capture popup (mutually exclusive); no `/translate` call (AC-48). |
| firstrun › choosing a language closes the window and translates the phrase in it | Filter + click a language row → window closes, translation fires in that language. |
| firstrun › closing the window is not a trap: the popup opens with the chip and Save still works | Close (X) → the capture popup appears with the "Choose language" chip; Save stores the card with no language, no `/translate` (AC-66). |
| firstrun › after a skip, the next selection opens the popup chip directly, not the window | Skip once → a later selection goes straight to the popup chip (the window is a one-time prompt, persisted). |
| firstrun › the chip re-opens the same language window (AC-66 recovery) | Tapping the popup's "Choose language" chip re-opens the window. |
| firstrun › AC-67: a card saved before a language was set fills in once a language is chosen | A seeded no-language card shows "Set language to translate"; choosing a language back-fills it and the background retry translates it (`[ru] …`). |

### Story 5.5 — instant hover labels (title a11y baseline) — `hover-labels.spec.ts`
AC-71: icon buttons carry the styled instant `.tip` label (CSS opacity-on-hover, not headless-assertable) plus a native `title` as the accessibility baseline. Tests assert the titles on the live surfaces. DD-15 resolved (b): the control-bar label renders above the button (inline, no portal).
| Test | Verifies |
|---|---|
| hover-labels › the control-bar Cards button carries a Cards title (DD-15 surface) | The Teleported control-bar Cards button has `title="Cards"` (the label renders above it — DD-15 b). |
| hover-labels › the cards-panel header buttons carry titles | "This video only" / "Settings" / "Close" header buttons each carry their `title`. |
| hover-labels › the capture popup pill buttons carry titles | Play again / Loop / Save / Close (Esc) popup-pill buttons each carry their `title`. |
| hover-labels › at the card limit the Save button title becomes "Limit reached" | At 100 cards the popup's Save is relabelled "Limit reached" and its `title` tracks the state (the label is not left lying about what the button does). |

### Story 6.4 — settings window — `settings-window.spec.ts`
The redesign settings window (a centered in-page window over a dimmed backdrop) opened from the CardsPanel gear, wired to the real settings store.
| Test | Verifies |
|---|---|
| settings-window › the cards-panel gear opens the settings window over a dimmed background (AC-37) | Panel gear → dialog "Settings" with the native-language row + the Pause-on-hover toggle. |
| settings-window › choosing a language in the sub-screen applies + persists it (AC-38 / AC-39) | The "Your language" row opens the search sub-screen; picking a language shows it in native script + writes `local:settings.native_language`. |
| settings-window › toggling Pause on hover applies + persists it | The switch flips + writes `local:settings.hover_to_pause`. |
| settings-window › opens with Pause on hover ON by default; toggling OFF persists across a reload (6.2 AC-63) | Fresh install → the switch is checked (6.2 default ON); toggle OFF → `hover_to_pause=false`; after reload the switch is restored OFF. (Migrated from the retired settings.spec — note the panel re-opens from persisted state, so Settings is opened directly after reload.) |
| settings-window › cloud settings appear after sign-in (down-sync) | `GET /profile` returns native language `ru` + hover ON → the settings window shows the switch checked + the language row "Русский" (Story 3.7 down-sync; migrated from signed-in.spec). |
| settings-window › the language sub-screen lists only translatable languages (no fi/el/he/vi) | Searching "Finnish" → "Nothing found" (untranslatable, removed with DEFAULT_LANGUAGES); "German" still resolves. |
| settings-window › the sub-screen back arrow returns to the main settings view | Back → the toggle is shown again and the search box is gone. |
| settings-window › Esc closes the settings window | Escape (focus on the gear) closes the window (onEscape settingsWindowOpen branch). |
| settings-window › opening settings while the first-run window is up shows only one dialog (mutual exclusion) | With the first-run window open, clicking the panel gear shows the settings dialog and hides "Choose your language" (no double-modal). |
| settings-window › a registered user who is offline sees read-only controls + a "Not synced" note | `seedSignedIn` + `profileGet: unavailable` → dimmed/disabled controls + the "Not synced · Settings work when you're online" footer (Story 3.7 AC4, restyled). |

### Story 2.5 / 6.3 / 6.4 — keyboard isolation for picker inputs — `keyboard.spec.ts`
| Test | Verifies |
|---|---|
| keyboard › typing in the first-run language window search does not leak keys to the page (6.3) | The redesign window is teleported OUT of the `.overlay` guard, so it isolates keys itself — `k`/`f` typed in its search never reach the page document. (The retired sidebar picker's `.overlay`-guard test was removed with the sidebar; this + the settings-window test cover the same "search doesn't leak keys" behavior.) |
| keyboard › typing in the settings window language search does not leak keys to the page (6.4) | Same isolation for the Story 6.4 settings window's language sub-screen search — `k`/`f` never reach the page document. |
| keyboard › keys typed outside a SayAgain input do reach the page | Keys typed with focus on a page element are NOT stopped — the page listener receives them. |

### Stories 3.6 / 3.7 / 4.x — signed-in account menu — `signed-in.spec.ts`
On the redesign CardsPanel account menu (the sidebar's SidebarAccount was retired,
T-56). A session is seeded straight into storage (`seedSignedIn`) — no real auth flow.
The cloud-settings down-sync + read-only offline coverage moved to `settings-window.spec.ts`.
| Test | Verifies |
|---|---|
| signed-in › signed out shows a Sign in entry | Anonymous → the CardsPanel guest state shows the "Sign in" button. |
| signed-in › a free account menu shows the email, Go Pro and Sign out (no Manage subscription) | Free session → the "Account" button → email + "Go Pro" + "Sign out", no "Manage subscription". |
| signed-in › a pro account menu shows Manage subscription, not Go Pro | Pro session (cloud profile active) → the "Account" menu → "Manage subscription", no "Go Pro". (The redesign account menu has no PRO badge — dropped with the sidebar's.) |
| signed-in › signing out reverts to signed-out and clears the card cache | Sign out → the guest "Sign in" returns and `local:cards` is emptied (DD-09). |

### Story 3.6 — token refresh on 401 — `refresh.spec.ts`
The fake backend rejects the seeded token until a refresh happens; the signed-in vs
signed-out signal is the CardsPanel account surface ("Account" vs guest "Sign in").
| Test | Verifies |
|---|---|
| refresh › an expired token is transparently refreshed once and the user stays signed in | Mount 401s → one single-flight `/auth/refresh` → the "Account" button stays (signed in), no second refresh. |
| refresh › a definitively rejected refresh signs the user out | Refresh 401 → forced sign-out → the guest "Sign in" (scoped to `say-again-ui` so it doesn't collide with the session-lost banner's Sign in). |
| refresh › an unreachable refresh keeps the user working | Refresh 503 → NO sign-out, the "Account" button stays. |
| refresh › a retry still 401 after a successful refresh signs out with no second refresh | Retry still 401 → sign-out; exactly one refresh (loop guard). |

### Story 3.4 — cloud card sync — `cards.spec.ts`
| Test | Verifies |
|---|---|
| cards › an anonymous save never calls the cloud | An anonymous save writes locally only — no `POST /cards`. |

### Stories 3.1 / 3.3 — auth page (Story 6.5 restyle) — `auth.spec.ts`
The auth page (`chrome-extension://<id>/auth.html`) drives its own forms against
the fake backend, now against the redesign AuthPage DOM (placeholders +
`role="alert"`). (Real Supabase auth — email OTP, Google — stays manual.)
| Test | Verifies |
|---|---|
| auth › sign-in with rejected credentials shows an error | Backend 401 → the sign-in form shows an error. |
| auth › a successful sign-in reaches the success view | Backend returns a session → forwarded to the worker → "You're in". |
| auth › sign-up advances to the email-confirmation step | Sign-up success (password + matching Confirm) → the confirm-email step with the pending email. |
| auth › sign-up with a mismatched confirmation is blocked before the backend | Confirm password differs → an error shows and the flow never advances (no account made). |
| auth › a wrong confirmation code shows an error | Confirm-email 401 → error on the code form. |
| auth › the forgot-password flow advances to the new-password step | Password-reset request → the new-password step. |
| auth › reset: mismatched new passwords are blocked and never reach success | Repeat-password differs → an error shows and the reset never sets a password. |
| auth › the sign-in button is disabled until the form is valid | Empty / short-password form keeps Sign in disabled; a valid email + 8+-char password enables it (Epic 3 client gating restored). |

### Stories 4.2 / 4.3 — upgrade & subscription management — `billing.spec.ts`
The happy-path "pro opens the portal" lives in redesign-cards-panel.spec (below); these
are the two failure branches, on the redesign surfaces (the sidebar was retired).
| Test | Verifies |
|---|---|
| billing › a 404 from the portal shows the generic "try again" notice and opens no tab | Pro account menu → "Manage subscription" with `billing.mode: not_found` → "Couldn't open subscription management — try again."; no portal tab. |
| billing › Upgrade shows a non-blocking unavailable notice when no payment link is configured | No `WXT_STRIPE_PAYMENT_LINK` in the build; anonymous at the 100-card cap → the player banner's Go Pro → "Upgrade is temporarily unavailable." |

### Redesign surfaces — Manage subscription, session-lost banner, Retry — `redesign-cards-panel.spec.ts`
Flows the shipping redesign exposes (the legacy MVP sidebar carried them before it was
retired, T-56): the control-bar Cards button → `CardsPanel` account menu + the
`PlayerBanner`. The account button is `aria-label="Account"` (use `exact`).
| Test | Verifies |
|---|---|
| redesign › a pro user opens the Stripe billing portal from the cards-panel account menu (4.3) | Pro session (cloud profile active) → panel account menu → "Manage subscription" → `POST /billing/portal` → a new tab at the returned URL. |
| redesign › a free user sees Go Pro, not Manage subscription | Free session → the account menu shows "Go Pro" and NO "Manage subscription". |
| redesign › a portal failure shows a non-blocking notice and opens no tab | Portal 503 → "Subscription management is temporarily unavailable — try again in a moment." + no portal tab (`uiStore.flash`, matching the legacy copy). |
| redesign › an involuntary sign-out shows the "session ended" banner; dismiss clears it (AC15) | Sign in cleanly, flip auth to `reject-always` + `refreshMode: unauthenticated`, then a `window.focus` re-pull → the profile 401 → refresh 401 → involuntary sign-out → broadcast('expired') → the player banner "Your session ended — sign in again"; its X clears it. Triggered on a foreground return (not the mount pull) so the content listener is registered before the broadcast. |
| redesign › the banner Sign in action opens the auth page in a new tab | The banner's "Sign in" → the worker opens `auth.html` in a new tab (reuses `openCardsAuth`). |
| redesign › a card at the retry cap shows "Translation failed" + Retry, and Retry re-translates it | Seed a pending card AND its `translation-retry` entry at `attempts: 6` in ONE atomic write (a later write races the worker's watch-triggered pass) → the panel shows "Translation failed" + Retry; Retry → `translate/retry` → the worker clears the entry + runs a pass → `[es] …` fills in. |

### Story 3.5 — sign-in merge, no data loss — `merge.spec.ts`
The sign-in merge re-uploads local cards on EVERY actual sign-in (not one-shot), so
signed-out / bulk-imported cards reach the cloud before the sign-in hydrate can wipe them.
Drives a REAL sign-in through the auth page. (This bulk fires synchronously on
`session-established`, so — unlike the alarm-driven steady-state sync — it IS observable.)
| Test | Verifies |
|---|---|
| merge › an already-merged account re-uploads its local cards on sign-in | Seed `merged-user-ids: ['user-1']` (so the OLD one-shot merge would skip) + local cards with NO outbox ops → a real sign-in → the fake backend's `received.bulk` contains all the seeded card ids (the re-runnable merge carried them up despite the account already being merged). |
| merge › cloud already has 60 cards + 60 local on sign-in → the deck caps at 100, oldest local dropped | **Still passes against the now-capped fake (B5)** — 60 realistically-unrealistic seeded cards are about two kilobytes, comfortably inside one chunk, which is exactly why this spec could never have caught DW-147. 2026-07-22 free-account limit fix: seed 60 cloud cards (older) + 60 local (newer) → a real sign-in → the client ships all 60 local cards and the SERVER does the capping, so the CLOUD settles at EXACTLY 100 (60 cloud kept + newest 40 local) and the 20 oldest local cards never reach it. The assertions are on the cloud, not on the local deck: the down-sync that would shrink the deck is alarm-driven and not observable inside the test's window, and the test says so in a comment. The fake backend mirrors the real server's keep-newest-within-limit bulk backstop. The 60 cloud seeds carry uuids from their own range (`c10dc10d-…`), so a failure says at a glance which side a surviving card came from — and so the list is one `listCards` will accept, which is the rule for anything put into the fake cloud. |

### DW-147 / DD-41 — the first sign-in that used to delete the user's cards — `bulk-upload-capacity.spec.ts`

The defect, as the person met it: they save phrases for a week without an account, sign in,
and their cards are gone — permanently, with nothing on screen to say so. Three things in a
row, none visible on its own. The backend capped **every** request body at 16 KB; the client
is allowed to send a hundred cards and a real card is ~700 bytes, so a full deck is ~70 KB
and the upload was refused before the handler read it. The sign-in path awaited that failure,
ignored it, and ran the hydrate — which treats the cloud as authoritative (DD-26). The cloud
was empty. So was the deck a moment later.

**Why `merge.spec.ts` above did not catch this, which is the part worth remembering.** It
signs in with sixty cards and watches them arrive, and it passed throughout the defect's
entire life — because the fake backend had **no body cap of any kind**, so the harness could
prove what the CLIENT does and could never prove what the SERVICE accepts, and sixty
deliberately-tiny seeded cards came to about two kilobytes anyway. Both halves had to change:
the fake now enforces the real caps, and these cases carry a payload at the real maximum, at
the real size (`makeRealisticCards` — see the helpers table for why the translation is
Cyrillic). All three drive a **real** sign-in through the auth page, because the merge fires
on `session-established` and this is a test about that moment.

| Test | Verifies |
|---|---|
| bulk-upload-capacity › signing in after saving a hundred real phrases puts every one of them in the cloud, and the deck still holds them all | **B1.** A subscriber (so the account's own free-tier backstop cannot be what truncates the payload — the only question is whether the request FITS), a hundred realistic local cards, and one card the CLOUD alone has. The fixture's size is asserted before anything is sent: bigger than the global cap the pre-fix service applied to this route, smaller than `bulkChunkBudgetBytes`, and >600 bytes a card — so nobody can shrink it back into meaninglessness without this line going red and saying why. Then: all hundred ids in `received.bulk`, `cardsBulkRefused` still 0, and `cardsBulk` **exactly 1** (DD-41's promise that a realistic first sign-in is still ONE request). The deck afterwards holds 101 — the hundred plus the other laptop's card, which is the positive control: it can only be there because the hydrate genuinely ran. Finally `upload-pending-user-ids` is empty, so nothing is left suppressing future hydrations. |
| bulk-upload-capacity › a deck of unusually long captions is sent in several requests, newest first, and still arrives whole | The **chunker**, and the only place it is visible from outside — every other spec here, before and after, sends exactly one request. A hundred cards with a dense caption line and a long translation come to more than `bulkChunkBudgetBytes`, so the client must split them: `cardsBulk` **> 1**, `cardsBulkRefused` **0** (the fake holds the client to its own budget, so a packer that shipped the whole array would count as a refusal, not an upload), the **first** card of the **first** request is the **newest** local card, and all hundred are in the cloud at the end. That ordering is a correctness requirement rather than tidiness: the server keeps the longest prefix of an incoming array that fits the remaining free slots, so "newest wins on overflow" only survives chunking if the newest cards take the slots first. The packer's arithmetic and `B7`'s overflow rule stay with the unit tests; what this asserts is the order that actually reached the wire. |
| bulk-upload-capacity › when the cloud refuses the upload, every card is still on the device and the panel says the server had a problem | **B3 + B4 in one scenario**, because they are one moment: `cardsBulk: { mode: 'validation' }` refuses the upload, and the cloud holds one card this device has never seen — which is the whole design, since hydration is cloud-authoritative, so had it run the deck would BE that single card. Asserted **data first**, deliberately (the probe below is why): the deck still holds exactly the five local cards and the cloud's card is absent; then `counts.cardsGet` is **0** — the guard sits before the download, so the list was never even fetched, which is the sharpest available reading of "the hydrate did not run". Before either, the test waits on two positive signals so it is not asserting into an empty room: the upload was attempted (`counts.cardsBulk` moved) and the durable guard is armed (`upload-pending-user-ids` = `['user-1']`). **Then B4:** open the watch snapshot — which ships **no captions**, and nothing is fed in — open the panel, and the footer shows the existing **"Server problem"** state — Lev's call: no new string, no new component, no new permission — with the cards it is warning about still on screen. A signal over an empty deck would be a worse outcome than silence. The missing transcript is the point rather than an accident: this spec used to inject one, because the footer's order put the upload signal below "No subtitles here", and a green test in conditions that may never occur in life is what hid the finding. The order now leads with a failed upload (`src/lib/cards/footer-status.ts`, unit-tested there), so this runs in the ordinary case. |

**Would they have failed before the fix?** Yes, and it was measured rather than reasoned
— see the probe note at the end of this file.

### Stories 5.2 / 5.3 — control-bar Cards button & slide-in panel — `cards-panel.spec.ts`
The redesign's Cards button is Teleported into the player's control bar by
`useControlBarHost` (open shadow DOM → Playwright pierces it). The `CardsPanel` it
toggles reads the SAME real cards / filter / limit / offline state the MVP Sidebar
does. All against the `youtube-watch-player-cards` snapshot. Footer/count/offline
states need a captured transcript, injected via a `sayagain-sniffer` `timedtext-body`
`window.postMessage` (the snapshot ships none, so the footer defaults to "No subtitles here").
| Test | Verifies |
|---|---|
| 5.2 › the Cards button appears in the control bar with a count badge | Button (aria-label "Cards") is injected into the control bar; badge shows the seeded card count ("3"). |
| 5.2 › clicking the button opens the panel; clicking again closes it | First click opens the panel (a seeded phrase shows); a second click on the same button toggles it shut. |
| 5.2 › the panel Close button (X) shuts the panel | The panel's Close control (aria-label "Close") removes the panel + its card text from the DOM. |
| 5.3 › shows seeded cards newest-first | Newest card renders geometrically above the oldest (the panel has no list role). |
| 5.3 › deleting a card removes it from the list and from storage | The first Delete control (aria-label "Delete card") removes the newest card from the DOM and shrinks `local:cards` 3→2. |
| 5.3 › clicking a card from another video navigates to that video | A card whose `video_id` ≠ the current video → click → full navigation to that video's URL (mirrors the sidebar Play test). |
| 5.3 › "This video only" filter narrows the list to the current video | The header focus button (aria-label "This video only") hides other-video cards, keeps this video's. |
| 5.3 › the panel open state persists across a reload | Opening the deck writes `local:ui.deck_open=true` — the ONE shared open state (DD-30); after a reload the deck comes back open with the seeded card on screen and no second click (migrated from the retired sidebar's open-state test). Re-aimed from the old `cards_panel_open` key name; the crossing between the two surfaces lives in `shared-deck-state.spec.ts`. |
| 5.3 › dangerous characters in a card render as literal text (no HTML injection) | A phrase `x <b> & "y"` matches `getByText(…, { exact: true })` as ONE text node — an injected `<b>` would split it, so this proves Vue escaped it (the stored-verbatim half stays in save.spec). |
| 5.3 › footer normal: "N/100 cards" count when a transcript is present | With a captured transcript and under the limit → footer shows the auto count "3/100 cards". |
| 5.3 › footer no subtitles: "No subtitles here" when this video has no transcript | No transcript captured → footer shows the "No subtitles here" note. Since DW-71 it is held back while a transcript may still land, so on this fixture (unknown track count) it appears once the sniffer's ~6 s of attempts run out — hence the longer wait in the spec. |
| 5.3 › footer limit: "You've saved 100 cards" even with a transcript | 100 cards + a transcript → the `limit` status beats `auto`; footer shows the limit line. |
| 5.3 › footer offline: signed-in + translate 503 → "Server problem" | Signed-in, native-language profile, `translate: unavailable` (503), a selection translates and gets a 503 → footer shows "Server problem" (backend reached; NOT "Not synced"). |
| 5.3 › footer offline: signed-in + translate network error → "Not synced" | Signed-in, `translate: network` (no connectivity), a selection fails with `network_error` → footer shows "Not synced" (cards sync when back online). |
| 5.3 › footer offline: anonymous + failed translate → plain "Offline" | Anonymous, `translate: network`, a selection fails with a network error → footer shows a plain "Offline" (NOT "Not synced" — an anon never syncs). |
| 5.3 › empty + filter ON → "No cards from this video" | No cards + the filter on → the "none in this video" empty hint. |
| 5.3 › empty + filter OFF → "Your saved cards will be here" | No cards + the filter off → the onboarding empty hint. |
| 5.2/5.3 › many cards: footer stays on screen and the list scrolls | 30 cards → the footer stays within the viewport (not pushed off-screen) and the card list is the scroll container. |
| 5.2/5.3 › a narrow player floats the Cards button to the top-left corner | Shrinking the player below 520px moves the button host from `.ytp-right-controls` to `#movie_player` (absolute top:10px/left:10px). |

### Story 6.1 — player notice banner — `player-banner.spec.ts`
One notice at a time inside the player, chosen by fixed priority: saved → session-lost → limit → no-subtitles → server-problem → offline.
| Test | Verifies |
|---|---|
| player-banner › a Save raises the "Saved!" notice, which auto-hides (~2s) | After a real Save the PlayerBanner 'saved' notice paints, then self-dismisses. |
| player-banner › at the 100-card cap the "limit" notice offers Go Pro | Seeding 100 cards (`atLimit`) → "You've saved 100 cards" + a Go Pro button. |
| player-banner › a signed-in user whose translate 503s sees the "Server problem" notice | `seedSignedIn` + a native-language profile + `translate: unavailable` (503) → a selection translates and gets a 503 (backend reached) → "Server problem" (NOT "Offline"). |
| player-banner › a signed-in user whose translate hits a network error sees a plain "Offline" notice | Same, but `translate: network` (socket aborted → `network_error`) → a plain "Offline" (same wording as anon), NOT "Server problem". 2026-07-22: network_error and 503 are now split. |
| player-banner › an anonymous user whose translate fails offline sees a plain "Offline" notice | Anonymous + `translate: network` + a native language → a selection fails with a network error → a plain "Offline" banner; an anon never shows "Server problem". |
| player-banner › a video with no transcript shows the "no-subtitles" notice, dismissible | A player with no captions/timedtext (`youtube-watch-player-nosubs`) → after the ~4s settle delay the notice appears; its X dismisses it for the mount. Note (DW-71): that fixture declares a POSITIVE zero caption tracks, which is why the notice is still the right answer there — and why it still appears at the settle delay rather than at exhaustion. |

### DW-71 — the shimmering subtitle skeleton — `subtitle-skeleton.spec.ts`
"No subtitles here — turn on subtitles to save phrases" used to appear whenever the transcript
failed to arrive, including on videos carrying dozens of caption tracks (DW-70: YouTube
answering `/api/timedtext` with `200 OK` and an empty body). A shimmering placeholder now
covers the "still trying" case; the sentence is kept only for videos that genuinely have no
captions — and only where we POSITIVELY know that (Lev, 2026-07-29): an unknown track count
shimmers too, because a needless shimmer ends in the honest notice when the attempts run out,
whereas a needless "No subtitles here" is the lie this change exists to remove.
The unit tests own the DECISION (`lib/player-ui/strip-visibility`, the transcript
store); these own the WIRE, every link of which fails silently: the MAIN-world sniffer reading
`ytInitialPlayerResponse` at `document_start`, its answer travelling the same postMessage
channel as the transcript, the isolated side filing it under the right videoId, and the
placeholder mounting inside the strip's OWN caption-layer host. Found by the marker attribute
`[data-sayagain-skeleton]` inside `[data-sayagain-strip]`'s shadow root — never by class name
(content-hashed). New fixtures: `youtube-watch-player-hascaptions` and
`youtube-watch-player-unknown-captions`. Note the fixture rule this created: every OTHER
snapshot now declares an empty `ytInitialPlayerResponse` (a positive zero), so the
placeholder — and the ~6 s wait before its fallback — stays out of the specs that are about
something else. Only the three DW-71 fixtures leave that question open.
| Test | Verifies |
|---|---|
| subtitle-skeleton › a captioned video whose transcript has not arrived shimmers instead of blaming the viewer | The page declares two caption tracks and posts no timedtext body → the placeholder mounts in the strip host and "No subtitles here" is absent. |
| subtitle-skeleton › once the attempts are exhausted the shimmer gives way to the plain notice | The fixture's player exposes no caption API, so the sniffer burns its ~6 s of tries and reports it has stopped → the shimmer goes and the notice appears. An endless shimmer would be its own lie. |
| subtitle-skeleton › a video that genuinely has no caption tracks never shimmers — it gets the notice | `youtube-watch-player-nosubs` declares a player response with no `captions` key — a POSITIVE zero → no placeholder at any point, and the honest notice at its usual settle delay. |
| subtitle-skeleton › a page whose caption list we cannot read shimmers rather than accusing (unknown ≠ none) | `youtube-watch-player-unknown-captions` carries no `ytInitialPlayerResponse` at all, so the count stays UNKNOWN → it shimmers with no notice, and still reaches the notice on exhaustion rather than shimmering forever. |
| subtitle-skeleton › an ad takes the shimmer off screen, exactly as it takes the strip off screen | Stamping `ad-showing` on the player root hides the placeholder; clearing it brings it back; a second ad hides it again. The placeholder obeys the strip's suppression floor because both derive from the same one. |
| subtitle-skeleton › turning subtitles off with YouTube’s own button takes the shimmer away too | Adding a `.ytp-subtitles-button` with `aria-pressed="false"` removes the placeholder — "turn subtitles off" must actually turn everything off. |

### Story 6.2 — first-capture coach hint — `first-capture-hint.spec.ts`
A one-time "Select a phrase to save it" pill in the player's caption layer, shown only before the first save and only with a live transcript to point at; retires permanently on first save or dismiss (persisted).
| Test | Verifies |
|---|---|
| first-capture-hint › shows the coach pill for a first-time user once a transcript is live | No cards + no transcript → hidden; injecting a transcript → the pill appears. |
| first-capture-hint › dismissing the hint (X) hides it, and it stays gone after a reload | Clicking Dismiss hides it; `firstCaptureHintDone` is persisted, so re-opening the watch page (with a transcript) never brings it back. |
| first-capture-hint › never shows once retired in a prior session (persisted flag, not card count) | Seeding the persisted `first_capture_hint_done` flag — NO cards — keeps the hint hidden even with a live transcript. Retirement is a first-session flag, not "this user has saved something". |
| first-capture-hint › opening the capture card retires the hint (AC-64) — before any save | On a caption fixture with a live transcript the hint shows; merely SELECTING a phrase (the capture card opens) retires it — no Save is performed at all (redesign fix: the gesture is learned the moment it is used). |
| first-capture-hint › does not resurrect after the user deletes every card (retirement is not card-count based) | Seed the retired flag AND one card, delete that card via the panel back to zero → the persisted flag keeps the hint from returning (Lev's fix #12). |

### Epic 7 (+ Story 8.1) — rolling subtitle strip — `strip.spec.ts`
The biggest spec file (19 tests): Epic 7's strip itself, the **Story 8.1** solid-plate
legibility fix, and the redesign's selection / loop / capture polish that all lives on the
same surface. **What this file proves is that the strip DRAWS; that it KEEPS drawing is
proved live** — see `live/checks/strip-persists.mjs` and the note in "Not automatable here"
below. Every test here hands the extension one transcript and never sends a second, so a
strip that appears correctly and then dies mid-playback (the 1.2.1 report) is invisible to
the whole file by construction. OUR strip replaces the native caption line. Fed by a `postStripTranscript(page, body, videoId)` helper — the videoId MUST match the current `?v=` (SMOKE_TEST) or the never-worse-than-native floor keeps the strip off (the other transcript helpers omit it on purpose). The clock is a `setClock(page, s)` helper that sets `video.currentTime`. The strip lives in an open shadow host `[data-sayagain-strip]` inside `#movie_player` (Playwright pierces it); the karaoke pill is asserted by its warm-sand `rgb(236,199,156)` background. Uses distinct words (alpha/bravo/…) so `getByText` never matches the fixture's own native caption line.
| Test | Verifies |
|---|---|
| strip › renders our own strip with the transcript lines when a matching transcript is live (7.1) | No strip lines before a transcript; after posting a matching-videoId transcript the strip draws OUR line inside the player. |
| strip › the strip stays off (native kept) when the transcript is for a different video (floor, 7.3) | A transcript posted with a mismatched videoId never draws (never-worse-than-native floor). |
| strip › ASR captions get the warm-sand karaoke pill; it advances with the clock (7.2) | At t=0.6s the sand pill is on "charlie"; stepping to 0.9s moves it to "delta". |
| strip › non-current lines sit on a fully opaque black plate; only the text dims (8.1, AC-75) | **Story 8.1** — the neighbour line's plate computes solid `rgb(0,0,0)` at `opacity:1` (no element-level transparency), and the dimming-with-distance lives on the text color's alpha instead; the current line's plate is the same solid black. The repo's only 8.1 coverage. |
| strip › clicking a line seeks the player to that line’s moment (7.4) | Clicking the second line (cue start 2000ms) seeks `video.currentTime` to ~2s. |
| strip › the white control-bar pill offers whole-line controls while the strip is live (7.5) | While the strip draws, the ControlBarPill (Back to now / Play again / Loop) is Teleported into the control bar via the shared useControlBarHost. |
| strip › Play again on the pill replays the current line from its start (7.5) | At t=1.0s (mid line 1, start 0), Play again seeks `video.currentTime` back to ~0. |
| strip › drag-capturing a phrase from a line opens the card WITHOUT seeking/playing (redesign #3) | A short drag can still make the browser fire a click, which used to seek to the line start and resume playback the instant the card appeared. The card opens and the clock stays where it was. |
| strip › looping a line holds that line (karaoke on its last word), never jumping to the next (redesign #2) | With the whole-line loop running, moving the clock past line 2's start keeps the display pinned to line 1 and the sand pill resting on its last word ("delta"), not a line-2 word. |
| strip › Play again replays the line then PAUSES at its end — the user resumes (redesign #2) | Play again seeks to the line start and plays; at the line's end the video is left **paused** and stays paused — a single play-through, not a loop. |
| strip › looping a SUB-phrase stops at the phrase end, not the line/next line (redesign phrase loop) | Drag-select "alpha bravo" (spoken end 0.6s) out of the line "alpha bravo charlie delta" (line end 2.0s) → Loop pauses at 0.7s. Pins the loop to the captured phrase, not the cue boundary. |
| strip › a selection spanning two lines keeps the boundary space and clears after capture | Dragging from the end of line 1 into line 2 captures "delta echo", never "deltaecho"; the native selection is then cleared so a later Play again can't re-read a stale range. |
| strip › a drag-selection shows the custom soft-blue rounded highlight plaque | While the drag is live, `useSelectionOverlay` draws its own soft-blue plaques (rgb 126,178,255) inside the strip shadow root — not the native `::selection`. |
| strip › while selecting on a wide player, an overshoot past the pill stays on the strip (pointer, not video) | On a 1400px player, a point 100px past the text mid-drag still hit-tests to the strip (band `pointer-events:auto` during a selection) with a `pointer` cursor — it does not fall through to the video and flip to a text caret. |
| strip › while the strip is live, the hidden native caption line is click-through (no caret over the strip) | Hiding the native `.caption-window` also sets `pointer-events:none`, so in fullscreen (where YouTube lays it over ours) it can't intercept the pointer. |
| strip › saving from the capture card keeps it open and turns Save into a green check (redesign) | After Save the "Saved phrase" dialog stays open and Save becomes the green "Saved" state — no auto-close, so Play again / Loop remain reachable. |
| strip › only the text (+ the gap right above/below it) captures — the band beside the text falls through | On a wide player, the centre of the line hit-tests to the strip text; 200px to its right hit-tests to nothing of ours (falls through to the video). |
| strip › whole-block (line-level) captions: no karaoke pill, and the capture card offers only Save | A json3 body with one seg per event (manual/incognito captions — all words share one start) draws plainly: no sand pill, and the capture card hides Play again / Loop because per-word timing doesn't exist. |
| strip › the caption band is click-through except on the text lines (finding #1) | The `.subzone` band is `pointer-events:none` so the video's click-to-pause / dblclick-fullscreen keep working; only the text lines capture. |

### Story 8.2 — deck replay opens the card replica — `deck-replay.spec.ts`
Clicking a saved card in the deck reopens the capture popup as a prefilled **replica** of
that card: the phrase, the STORED translation and the green "Saved" state, with NO
`/translate` call (FR29, AC-76/AC-77, DD-17, T-59). Cross-video goes through the one-shot
`local:pendingCardReplay` handoff that survives the full page reload. Same ASR transcript
shape as `strip.spec.ts`, so a replay that stops at 0.6s proves the saved PHRASE was
replayed and not the whole line. Story 8.1's plates and this file share the
`youtube-watch-player-cards` snapshot.
| Test | Verifies |
|---|---|
| deck-replay › same video: the popup opens prefilled + saved, with NO translate request (AC-76) | Clicking a seeded card on its own video shows phrase + stored translation + the "Saved" button, and `counts.translate` is still 0. |
| deck-replay › same video: a replica whose stored language differs still shows it as-is (T-59) | Native language `fr`, card translated to `ru` → the stored Russian is shown untouched, still with no translate call. |
| deck-replay › cross video: full reload lands on the card moment and auto-opens the replica; the handoff is one-shot (AC-77) | Clicking an other-video card fully reloads to `?v=OTHER_VID&t=30`, the replica opens by itself with no translate call, `pendingCardReplay` is consumed, and a plain reload does NOT reopen it. |
| deck-replay › a same-video hydration churn does NOT rebuild the app — the open deck replica stays put (no flicker, Story 10.3) | An unannounced same-video URL churn (+ a mid-roll ad) leaves the popup visible and the `say-again-ui` host the SAME element, asserted after the full watchdog window (1 s poll + 2 s grace) has elapsed. |
| deck-replay › cross video: the auto-replay covers the saved PHRASE and pauses, not the whole line | The auto-replay WAITS for the destination transcript, then plays from 0 and pauses past the phrase end (0.6s) — a whole-line replay would still be playing at 0.7s. |
| deck-replay › a card with a pending translation falls back to the normal translate flow | With no stored translation the popup shows a LIVE pipeline result (`[ru] …`) and the API genuinely is called — the no-call rule applies only to stored translations. |

#### B1 — the dashboard deck must land the same arrival (AC-90, FR34, DD-17)
Same file, second describe block. The deck on **no-video** pages (opened via `openHome`,
the `youtube-home.html` snapshot) has to finish where the watch-page deck finishes: the
card's video, the card reopened prefilled, the phrase played once and paused. That path is
always a real page load (AC-90 / FR34 — only a genuine load makes YouTube honour `?t=`), so
it must travel through the same one-shot `local:pendingCardReplay` handoff. These are the
home-feed twins of the two cross-video cases above; "the watch-page deck is unchanged" is
carried by those cases continuing to pass, not by a near-duplicate of them.
| Test | Verifies |
|---|---|
| deck-replay › from the home feed: pressing Play on a deck card loads that video with the card reopened, prefilled and saved, and no translate request (AC-90, AC-77) | From `youtube.com/`, opening the deck and clicking an other-video card loads `?v=OTHER_VID&t=30`, and the replica opens by itself with phrase + stored translation + the green "Saved" state; `counts.translate` is still 0. |
| deck-replay › from the home feed: the card that reopened does not come back on the next plain reload (DD-17) | After the dashboard arrival, `pendingCardReplay` is consumed (null in storage) and a plain reload of that same video does NOT reopen the popup — asserted only after `load` **plus** the full watchdog window has elapsed, because a bare count-of-zero straight after mount is satisfied by "not built yet" and would pass with one-shot-ness completely broken. |
| deck-replay › from the home feed: the arrival plays the saved PHRASE once and pauses at its end, not on into the next line (AC-77) | The arrival WAITS for the destination transcript, then plays from 0 and is paused at 0.7s — past the phrase end (0.6s), well before the line end (2.0s), which a whole-line replay would still be playing through. The same phrase-not-line rule is then checked as the user sees it: the reopened card reads `alpha bravo` and does **not** contain `charlie`. |

**Not automatable here (DEV_RULES §10).** The second clause of DD-17's handoff — *a dashboard Play
whose handoff WRITE FAILS still navigates, only without the auto-opened card* — is not
expressible in this harness: nothing here can make `chrome.storage.local.set` reject on
demand (the storage seeding helpers write through the service worker, they cannot arm a
failure), and forcing a real quota error would be a fragile proxy for a different fault.
Making it testable needs new harness machinery — a fault-injection hook around the storage
item — which is `e2e-author`'s call, not this stage's. Until then it is covered by reading
the degradation path in review, exactly as the watch page's identical clause
(`App.vue:960-965`) already is.

### Story 8.3 — in-card sand karaoke — `card-karaoke.spec.ts`
While the capture card's fragment is looped/replayed, the phrase INSIDE the card wears the
same warm-sand pill (`rgb(236,199,156)`) as the strip, resting on the phrase's last word
through the loop's silent gap, and no pill at all when playback isn't active (FR30, AC-78).
The fixture `<video>` has no media, so the clock is driven by hand as in `strip.spec.ts`.
| Test | Verifies |
|---|---|
| card-karaoke › the card phrase wears the sand pill during Loop and rests on the last word in the gap (AC-78) | No pill before playback; Loop seeks to the phrase start → "alpha", then the pill tracks "bravo" / "charlie" with the clock and rests on the last word; stopping the loop removes it. |
| card-karaoke › a line-level (whole-block) track degrades to the plain phrase — no word spans, no pill (AC-78 degrade) | With whole-block captions the card renders plain text — zero per-word `<span>`s — instead of a highlight that would jump straight to the last word and stick. |

### Story 9.1 — theme follows YouTube — `theme.spec.ts`
YouTube marks dark mode with the `dark` attribute on `<html>`; the snapshot pages ship WITHOUT it, so the harness default is exactly YouTube's light mode. Tests flip the attribute via `page.evaluate` — the same signal a real theme switch produces (no reload; the extension's MutationObserver reacts live). Colors are asserted as computed values of the shared `--sa-*` tokens (`theme-tokens.css`): panel `#181818` dark / `#fff` light, settings sheet `#202020`.
| Test | Verifies |
|---|---|
| theme › no dark attribute → the cards panel renders light (AC-79) | Default (light) page: the open panel's deck computes `data-sa-theme="light"`, white background, near-black text. |
| theme › html[dark] set before opening → the cards panel renders dark (AC-79) | With `html[dark]`, the panel opens in the dark palette — no regression vs the pre-theme look. |
| theme › flipping YouTube theme re-colors the OPEN panel live, both ways (AC-79) | Toggling the attribute with the panel open re-colors it in place (light→dark→light), proving the MutationObserver path — no remount. |
| theme › the settings window over the player stays dark in light theme (AC-80) | On a light page, the watch-page settings sheet keeps the dark palette (`data-sa-theme="dark"` hard-bound — over-video surfaces never theme). |

### Story 9.2 — dashboard: cards deck from no-video pages — `dashboard.spec.ts`
The home feed is served from the `youtube-home.html` snapshot (no player; routes for `https://www.youtube.com/` and `/?**` in `fixtures.ts`, opened via the `openHome` fixture). The content script routes its mount by surface: the watch app on `/watch`, the thin dashboard app (right-edge tab + the same CardsPanel minus the video filter) on other pages of the main site.

**The routing table itself is NOT proved here, and that split is deliberate.** It lives in one pure function — `src/lib/youtube/surface-router.ts` — and is asserted address by address in `src/lib/youtube/surface-router.test.ts` (46 rows: both hosts, `/watch` and its prefix neighbours, all five blocked segments, other subdomains, unparseable input). What e2e proves is the **wiring** — that the entrypoint asks the router and obeys the answer — via `dashboard.spec.ts` ("no dashboard tab on a watch page; no control-bar Cards button on the home feed") and `settle.spec.ts` (the absence of a surface is observable at all). **Not automatable here:** that YouTube's popped-out live chat really is served at `/live_chat`. A snapshot would only prove we route our own guess about that address correctly, which is precisely the part that is a guess — so it is a declared manual check (DEV_RULES §10), not a missing test.
| Test | Verifies |
|---|---|
| dashboard › the tab appears on the home feed with a compact count; the deck is closed (AC-81) | The "Open cards" tab mounts on the home page showing the count; no deck content until clicked. |
| dashboard › the tab is shown even at 0 cards, with no number rendered (AC-81) | Discoverability at zero: the tab is present, the count label is absent. |
| dashboard › big counts go compact on the tab only — the panel keeps the full number (AC-82) | 1 500 seeded cards → `1.5k` on the tab; the opened panel shows full numbers (the free-tier limit footer). |
| dashboard › no dashboard tab on a watch page; no control-bar Cards button on the home feed (AC-81, DD-19) | Surface routing: each opener exists only on its own surface. |
| dashboard › tab click slides the deck in; it has no "This video only" filter; X closes it (AC-83) | Open/close + `filterAvailable=false` (no current video to filter by). |
| dashboard › the deck open state persists across a reload (AC-83, DD-30) | The deck's open state survives a reload of the home feed. The row used to say "its own key" — that stopped being true at DD-30: there is now ONE shared `deck_open` for both surfaces, not a `dashboard_open` of its own. |
| dashboard › clicking a card navigates to its video at the timestamp (AC-83) | Full-reload cross-video navigation to `watch?v=…&t=…` (T-10 path), served from the local snapshot. |
| dashboard › the gear opens the settings window with no player present (AC-83) | SettingsWindow renders in a plain fixed host (no Teleport, no caption-layer host). |
| dashboard › the deck follows YouTube theme; the tab stays accent-blue in both (AC-79, AC-81) | Light/dark deck via `html[dark]`; the tab is the deliberate non-theming brand surface. |

### One shared deck open state, both surfaces — `shared-deck-state.spec.ts` (DD-30)
The deck's open/closed state used to be two persisted switches — `cards_panel_open` for the
watch page, `dashboard_open` for the dashboard. Since DD-30 it is **one** field, `deck_open`,
at ui-state **v6**: opened on either surface means opened on the other.

This is the one area that genuinely needs two pages open at once. The two surfaces are two
separately mounted apps (DD-19) and no unit test can hold both, so "the user opens the deck on
the home feed, clicks a video, and finds it already open" is only observable here. Tests seed
`local:ui` through `seedUiState` (current shape, v6) or `seedLegacyUiStateV5` (the pre-upgrade
shape, left at v5 **on purpose** so the real WXT migration chain runs on first read).
| Test | Verifies |
|---|---|
| shared-deck-state › open the deck on the home feed, then click into a video → it is already open there | Dashboard → watch crossing: one click on the right-edge tab, then a fresh watch page shows the deck open with no second click. |
| shared-deck-state › open the deck on a video, then go to the home feed → it is already open there | The mirror direction: watch → dashboard. Both are asserted because an implementation that only propagates one way passes either one alone. |
| shared-deck-state › close it on a video, then open the home feed → it is closed there | Closing crosses too. Without this, a deck that opens everywhere and never closes anywhere would pass DD-30 in full. |
| shared-deck-state › close it on the home feed, then open a video → it is closed there | The mirror direction for closing. |
| shared-deck-state › the control-bar button still toggles shut on its own surface, and that shuts it everywhere | The entry point used as a toggle (not the panel's X) — the other way a user closes it on a watch page. |
| shared-deck-state › open on the home feed survives a reload of the home feed | Persistence of the shared state on the dashboard surface. |
| shared-deck-state › CLOSED also survives a reload — nothing opens by itself | The negative half: persistence that only ever restores "open" is indistinguishable from a deck that is always open. |
| shared-deck-state › an in-page jump to another video re-mounts the app with the deck still open | A different `?v=` does the load-bearing full rebuild (DD-19); the spec waits for a genuinely NEW `say-again-ui` host before asserting, so it cannot pass by reading the old one. |
| shared-deck-state › an in-page jump from a video to the home feed keeps the deck open across the surface swap | The crossing with no page load at all: the watch app is torn down, the dashboard app takes its place, and the deck stays open (watch opener gone, dashboard tab present). |
| shared-deck-state › a deck left open on watch pages before the update is open on the dashboard after it | The real migration chain, end to end: a v5 record with `cards_panel_open: true` → the surface that never had it open shows it open, `ui$` reaches v6, and both old keys are gone from disk. |
| shared-deck-state › a deck left open on the dashboard before the update is open on a watch page after it | The other side of "either open means open" (the case "take the watch page's value" would get wrong). |
| shared-deck-state › a user who had it closed on both surfaces still has it closed, and keeps every other setting | Both false → closed, and `sidebar_open` / `current_video_only` / `first_capture_hint_done` / `first_run_language_prompted` come through the upgrade with the values the user had set (DD-30). |
| shared-deck-state › the migrated "current video only" filter is still applied to the deck it opens | The behavioural half of DD-30's migration: the filter did not merely survive as a stored value, it still filters. |
| shared-deck-state › with the deck open on both, each surface still shows only its own opener | Sharing the state did not merge the entry points: the control-bar Cards button exists only on watch, the right-edge tab only on no-video pages. |
| shared-deck-state › the "This video only" filter is on the watch deck and absent from the dashboard deck | What stays per-surface is *what the deck shows*, not *whether it is showing*. |
| shared-deck-state › the dashboard tab is still shown at 0 cards even though the shared state says open | AC-81 under the new regime: discoverability at zero does not depend on the deck state, and an open-but-empty deck does not swallow the tab. |
| shared-deck-state › the filter is per-surface state, not deck state — turning it on does not touch deck_open | The field-scoped write (DD-30): flipping the filter writes `current_video_only` alone and leaves `deck_open` where it was. |

**Also covered elsewhere, on purpose:**
- `first-capture-hint.spec.ts` seeds `ui$: { v: 4 }` and lets the whole chain run. That makes
  every e2e pass a live **v4 → v5 → v6** migration — the cheapest real evidence DD-30's migration holds.
  Do **not** "fix" that seed forward.
- The merge rule itself (all four combinations of the two old switches, the dropped keys, the
  surviving fields, and the ugly inputs — a missing key, a non-boolean) is unit-tested in
  `src/lib/storage/ui-state-repository.test.ts`, which drives the repository's real migration
  steps directly. It has to be there rather than here: WXT **swallows a throwing migration**
  (it catches and logs), so a failure would leave the record at its old shape with nothing on
  screen to say so — a browser-level test would only see "the deck did not open".
- The field-scoped write path (a patch to one field not disturbing another that changed
  underneath, and two patches racing) is unit-tested in the same file — two browser tabs
  writing in the same instant is not reproducible here.

**Not automatable here:** nothing new. The shared state is entirely client-side and storage-backed.

### Auto-enable captions — ASR track by audio-track language — `auto-captions.spec.ts`
A multi-audio video (original + dubs) exposes several ASR tracks. Auto-enable must pick the ASR subtitle whose language matches the CURRENTLY PLAYING audio track, so the karaoke strip runs the same language the user hears — not just the first ASR. Drives the REAL main-world sniffer against the `youtube-watch-player-multiaudio` mock: a test sets `window.__SA_E2E = { tracks, audio }` (+ optional `ytInitialPlayerResponse`), fires `request-auto-captions` (as App.vue does on mount), and asserts `window.__saSelectedTrack.languageCode`.
| Test | Verifies |
|---|---|
| auto-captions › multi-audio: exact language match | Spanish audio + tracklist [en, es] → the **es** ASR is selected (the old code picked the first, en). |
| auto-captions › multi-audio: base-language match | en-US audio (no exact entry) matches the plain **en** ASR (`en-US` ↔ `en`). |
| auto-captions › multi-audio: no match falls back to the first ASR | fr audio with no fr ASR → the first ASR (**en**), never empty. |
| auto-captions › multi-audio: real getAudioTrack shape | Real object (no top-level languageCode; language in a nested `"<lang>.<n>"` id like `es-US.4`, plus a caption URL carrying `&lang=en&`) → the parse reads the AUDIO id (**es**), not the caption URL. |
| auto-captions › forces the ORIGINAL language | The selected track has `translationLanguage` EXPLICITLY null → YouTube fetches the untranslated body (defeats account/locale auto-translate, e.g. English ASR served as `tlang=ar`). |
| auto-captions › multi-audio: source-B fallback via ytInitialPlayerResponse | No usable `getAudioTrack()`; the default audio track maps through `playerCaptionsTracklistRenderer.audioTracks` to the **es** caption track. |
| auto-captions › single-audio regression | One ASR track + no audio API data → the sole ASR (**en**) is selected unchanged (single-audio videos untouched). |

### Story 10.1 — mount-readiness boundary — `settle.spec.ts`
The content script gates its mount on a per-surface "YouTube settled" signal (watch → player root; no-video → rendered masthead) with a `readyState`-complete fallback and a 5 s hard-timeout backstop (DD-20). The delayed fixture withholds both signals so the wait is observable; the spec then drives the signal by injecting a `#movie_player`.
| Test | Verifies |
|---|---|
| settle › does not paint any surface before the player appears, then mounts with no false notice | With no player and `readyState=interactive`, `say-again-ui` stays unmounted through a 1.5 s quiet window; injecting a `#movie_player` mounts it within one poll, and no "Subtitles not detected." shows (AC-84). |
| settle › mounts at the hard timeout when nothing settles, shows the no-player notice, then self-heals | With nothing ever settling, the UI still appears at the 5 s ceiling (never fails to appear, AC-84/T-60); the notice surfaces after its ~4 s grace and then **clears itself** when a player is injected late (AC-85). |

### Story 10.2 — no subtitle interaction during ads — `ad-quiescence.spec.ts`
While an ad plays (`ad-showing` on the player root, `adapter.isAdPlaying()`), the native-caption select→capture pipeline and same-video card replay are suppressed (DD-21). The strip and its controls are already ad-gated (Epic 7 `active`); these cover the paths OUTSIDE that gate. Ads are simulated by toggling `ad-showing` (as `deck-replay.spec.ts` does). The **selectable-caption CSS scope** itself (`:not(.ad-showing):not(.ad-interrupting)`) is pinned by a unit test (`src/lib/adapters/youtube-player-adapter.test.ts`) — the bare e2e fixtures have no base `user-select:none` to observe, so the JS guard is what's asserted here.
| Test | Verifies |
|---|---|
| ad-quiescence › a native-caption selection during an ad does not open the capture popup; after the ad it does | With `ad-showing` set, a full drag-select of the caption never opens the "Saved phrase" popup (the handleMouseUp `isAdPlaying` guard); removing the class → the same gesture opens it (AC-87). |
| ad-quiescence › playing a same-video card during an ad defers the seek until the ad ends | With `ad-showing` set, clicking a same-video card's Play does NOT seek the ad's `<video>` (currentTime stays away from the 42 s moment) and opens no replica; removing the class → the deferred replay seeks to 42 and opens the replica (AC-88). |

### Story 11.2 — in-page SPA navigation — `spa-navigation.spec.ts`
Since Story 11.1 the extension routes navigation on YouTube's own `yt-navigate-finish` event (DD-22), so a test can finally reproduce a genuine in-page navigation instead of standing one up with a full page load: `simulateYtNavigate` changes the URL and dispatches the event from the page's main world (the isolated-world listener receives it — DOM events cross the boundary). `simulateUrlChangeOnly` omits the event, which is both YouTube's same-video hydration churn and the shape of a YouTube that stopped firing it. Every test proves the document was never reloaded by marking `window` beforehand, and detects a rebuild by comparing the `say-again-ui` host's DOM identity.
| Test | Verifies |
|---|---|
| spa-navigation › switching to another video in-page rebuilds the app for the new video | An announced navigation to a different `?v=` produces exactly one overlay carried by a **new** host (the load-bearing per-video remount) with no page load (AC-86, AC-89, DD-19). |
| spa-navigation › the same video re-announced does not rebuild anything | Same `?v=` with cosmetic params only → the host is the **same** element even after the watchdog window elapses; nothing flickers (AC-86, Story 10.3). |
| spa-navigation › moving between two no-video pages keeps the dashboard tab mounted | home → search → channel, all announced: the tab stays visible on the **same** host, no teardown (AC-86 — the case previously listed as not automatable). |
| spa-navigation › navigating from a no-video page onto a video swaps the surface in-page | dashboard → watch: the right-edge tab is gone, one overlay remains, no page load (DD-19). |
| spa-navigation › a navigation YouTube never announces is still routed, by the URL watchdog | URL changed with **no** event → the app still remounts for the new video within poll + grace. The fallback drill: this goes red if the watchdog is ever removed (AC-89, DD-22, T-61). |

> **Promoted out of "Not automatable here" by Story 11.2:** the **dashboard tab no-blink
> across in-page SPA navigation** case (AC-86). It used to be listed as undrivable because
> "WXT patches history in the isolated world" — which was never true (WXT polls the URL).
> Once the extension began routing on YouTube's own navigation event (DD-22), a test could
> reproduce a real in-page navigation, and the case is covered by the third row above.
> In-page SPA navigation IS automatable here; do not re-add it to that list.

### Story 12.2 — the review session — `review-session.spec.ts`
| Test | Verifies |
|---|---|
| entry › the header shows a review button badged with the due count | The launcher exists in the cards-panel header and its badge carries the number due (AC-91). |
| entry › the review sheet opens INSIDE the cards panel | The sheet's box is contained by the panel's — never a full-page takeover (AC-91). |
| entry › with nothing due there is no badge and the sheet says "all caught up" | Zero due → no badge, the all-caught-up state, and no way to start an empty session (AC-91). |
| entry › the size stepper is clamped to the number of cards due | Default 20 capped by the 3 due; "More cards" disabled at the ceiling, "Fewer cards" disabled at 1 (AC-41). |
| entry › Start begins a session of exactly the chosen size | Stepping 5 → 3 then Start gives "1 / 3" (AC-41). |
| card › before reveal the card hides the phrase, translation and video title | Only the media half, the hint, Show answer and the progress line (AC-92). |
| card › Show answer reveals phrase, translation, source and four graded buttons | Reveal shows all four, each labelled with the interval it produces (`<1m` / `8m` / `1d` / `4d`) (AC-92, DD-25). |
| card › with no player the card falls back to text only and still works | The text-only floor: reveal and rating unaffected (AC-18). Story 12.4 adds the player. |
| card › rating writes the new schedule onto the card and advances | `local:cards` shows the rated card moved a day out with `srs_reps` 1; progress advances (AC-17). |
| card › Again brings the same card back before the session ends | The card returns after the others, without lengthening the session (AC-17). |
| ending › ending the session early keeps the ratings already given | Abort → panel back, the one rated card keeps its new schedule (AC-96). |
| ending › finishing shows how many cards were reviewed and the rating breakdown | Summary count + per-rating tallies (AC-43). |
| ending › the badge drops as cards leave the due queue | After reviewing everything the badge is gone. |
| reach › a card saved just now is already due | Capture → Save → the badge reads 1 (AC-93). Regression guard for a frozen "now". |
| reach › review is available from the dashboard too | Same flow from the home feed, with no video open (AC-91). |

### Story 12.3 — rating sync & last-write-wins — `review-sync.spec.ts`
| Test | Verifies |
|---|---|
| a rating given while signed in reaches the backend | `POST /cards/:id/review` receives the card id and the new state (FR40). |
| ratings given with no network are delivered once it returns, none lost | Three ratings with the socket destroyed stay correct locally, then all three reach the backend after `cardsReview` flips to `ok` (AC-93). |
| an older rating loses to a newer stored one, and still succeeds | The stored (newer) schedule is untouched and the request answers 200 — the conflict is resolved, not retried (AC-94). |
| a hydrate does not overwrite a newer local rating | With the cloud copy left unreviewed, a hydrate keeps this device's newer schedule (AC-94, DD-26). The hydrate is **staged**, not waited for: the `GET /cards` is held open (`cardsGet: { mode: 'hold' }`) across the rating, a card only the cloud has is dropped into the list while it is parked, and the release is followed by polling `local:cards` until that card arrives. Its arrival is the positive control — the proof that a cloud list was **applied** over the local one **after** the rating, which is the only event AC-94 has an opinion about. |
| rating a card on a full free account is accepted | `cardsPost` in `limit` mode; the review still lands — a rating is not a save (FR40). |
| a rating for a card the cloud no longer has is dropped | A 404 dequeues the op instead of wedging the outbox (DD-26). |

**Fake-backend control (`/__test/config`)**: `cardsReview: { mode }` — `ok` (applies the same conditional last-write-wins rule as the real repository) | `unavailable` (503) | `network` (socket destroyed) | `not-found` (404). `/__test/state` additionally exposes `counts.cardsReview`, `received.reviews` and the full `cards` rows.

**Note for anyone extending `review-sync.spec.ts`**: for a signed-in user the cloud is authoritative for *which* cards exist, and the first-sign-in merge bulk-uploads whatever is in local storage. So each spec seeds the same cards on both sides, and "a card the cloud does not have" is not a state these specs can construct.

> **CLOSED, and the closing is more useful than the entry was.** The finding raised here on 2026-08-09 was that these specs seeded the fake cloud with `makeDueCards`, whose ids were `seed-0001` and therefore not uuids, so `listCards` rejected every list and **no hydrate ever ran** — while *"a hydrate does not overwrite a newer local rating"* waited on `counts.cardsGet`, which measures that a fetch was **made** and never that its result was **applied**. Both halves are now fixed: `makeCard` mints a real uuid, so the cloud accepts what any spec seeds, and the AC-94 test gates on a **cloud-only card reaching `local:cards`** instead of on a counter. **AC-94 holds once the hydration really runs** — the rewritten test passes against unmodified production code, which was not knowable before. **And the repair was demonstrated rather than asserted.** `hydration-merge.ts`'s last-write-wins branch was replaced with an unconditional `return c` (the cloud row wins, DD-26's merge deleted) and the extension rebuilt: the rewritten test fails on `expect(local.srs_reviewed_at).not.toBeNull()` — the learner's rating rolled back to unreviewed — while the **old** test, ids and all, passes green against that same broken build. That pair is the whole finding in one run: the counting gate could not see a merge that had been removed entirely.

### Story 12.4 — the review card's own player — `review-player.spec.ts`
| Test | Verifies |
|---|---|
| the card loads its video and moment into the player | The relay is told the card's `videoId` and start second, and the "Playing the moment" chip appears (AC-16, FR39). |
| the next card from a DIFFERENT video plays with no navigation and no reload | The relay switches video while `page.url()` is unchanged — the whole point of the relay (AC-95). |
| the host page video is paused while a session runs | No two soundtracks at once (AC-95). |
| Play again re-seeks the moment | The relay receives a seek back to the card's timestamp (FR39). |
| a video the player refuses drops the card to text only | `reviewPlayer: 'error'` → the text-only floor, and reveal + rating still work (AC-18). |
| a relay that never reports ready falls back once the timeout elapses | `reviewPlayer: 'never-ready'` → the readiness timeout decides (AC-18). |
| an unreachable relay (backend down) also falls back to text only | `reviewPlayer: 'missing'` (404) → same floor (AC-18, DD-27). |
| one dead video does not condemn the next card | The verdict is per card, not per session. |
| a card mid-session whose video goes silent still falls back, and rating still works | Card 1 plays (so the relay frame is reused, not remounted), then card 2's video answers nothing — no ready, no error. The readiness timeout is armed per card, so the text-only floor still catches it (AC-18, AC-95). |
| the moment plays once, then the video pauses instead of running on | The segment model: it stops inside the moment rather than running into the rest of the video (Lev's live-review finding, 2026-07-25). |
| Play again repeats the moment and stops again | A second pass seeks back and pauses again. |
| Loop repeats the moment until it is switched off | Repeats on its own; switching the loop off resumes rather than stranding the player paused. |
| a card that carries its phrase end stops at the phrase, not at the line span | The segment is what the learner SAVED: a card with a ~2 s phrase end stops there, not at the captionless fallback span (Lev's live-review finding, 2026-07-25). |
| a card saved before the field still plays, on the fallback span | Cards with no stored end keep working — longer, but still bounded, and they still stop (T-66). |

**Harness notes — the clock.** The stub relay keeps a real 1x clock and reports it, because
the card's replay/loop is driven by the reported position — a stub that never ticked would
make "plays once and stops" untestable. That is why the three segment specs above run in
real seconds (a segment is ~6 s, a loop gap another ~6 s) and carry their own longer timeout.

**Harness notes — the relay.** The fake backend serves its own relay page driving a LOCAL stub, so no
spec touches real YouTube; the stub speaks the same `sayagain-review-player` protocol as
the production relay. Modes via `/__test/config`: `reviewPlayer: { mode: 'ok' | 'error' |
'never-ready' | 'missing', silentVideoId }`. The mode is baked into the relay script when
it loads, so flipping it mid-session has no effect on an already-framed relay;
`silentVideoId` exists for exactly that case — the relay behaves normally except for the
one video id it refuses to answer for at all (no ready, no error).

The relay is served to the browser from **`https://relay.sayagain.test`**, fulfilled by
`fixtures.ts` from the fake backend. Reason: a page on `https://www.youtube.com` cannot
frame an `http://localhost` origin — mixed content is blocked before the request is made —
and the relay must remain a separate origin from both youtube.com and the extension, which
is the only reason it exists (A-21). The e2e build points `WXT_REVIEW_RELAY_URL` there.

### The toolbar on/off switch — `toolbar-toggle.spec.ts` (DD-31, SRS §4.18)
The criteria are **AC-97** (on by default), **AC-98** (one click clears and restores every open
tab, with no reload, no playback jump, no stylesheet left in the page, the CURRENT url's surface
on the way back, and the click working from any tab), **AC-99** (the indicator, whose copy is
UX-DR-23) and **AC-100** (nothing is destroyed), all in `docs/mvp/srs.md` §4.18. The test names
carried that batch's journal-local working ids until 2026-08-03; they were repointed when the
journal-id guard went into `scripts/batches.mjs`, whose `finish` step now refuses to drop the
journal while any such id survives outside it — the moment those ids would become pointers to
nothing. (The ids themselves are not spelled out here on purpose: the guard scans this file,
and a worked example inside the text it scans is a self-reference that refuses every close-out.
That trap has now fired three times — on the guard's source, its test, and its documentation.)

One stored boolean, `local:extensionEnabled` (raw key `extensionEnabled`, a bare boolean with
no `$` metadata, default `true` when absent), is the whole feature. Everything else — the
toolbar badge and tooltip, and what is present in every open YouTube tab — is a **projection**
of it, delivered by `storage.onChanged`. **This feature touches no backend**, so nothing was
added to `fake-backend/server.mjs` for it.

**How the click is driven, stated rather than blurred.** Playwright cannot click real browser
chrome, and `chrome.action.onClicked.dispatch` is an **internal test binding, not the extension
API** — a spec built on it could go on passing long after a physical click had stopped reaching
the handler. So every test here flips the **flag** (`seedExtensionEnabled`, written through the
service worker) and owns everything downstream of it. The one-line binding between the physical
click and `toggleEnabled` is covered by **nothing automated**; it is a declared manual gate,
`DW-84`, not a coverage claim this file makes.

The watch surface is the `youtube-watch-player-cards` snapshot (control bar for the Cards
button, caption line for the strip); the no-video surface is the home feed via `openHome`.
| Test | Verifies |
|---|---|
| toolbar-toggle › installing it and never touching the toolbar: YouTube looks exactly as it does today (AC-97) | **Nothing seeds the flag.** A watch page comes up with the shadow host, the control-bar Cards button, the strip and the page stylesheet; the home feed comes up with the right-edge tab — and `extensionEnabled` is still **absent from storage**, so it really was the default that decided it. The one test in the file that can fail if the install default flips; a spec that always seeds `true` proves only that the seeder works. |
| toolbar-toggle › switching it off empties every open YouTube tab at once — a video and the home feed — with no reload (AC-98) | **Two tabs open at once.** With the strip live and the Cards button present on the watch page and the deck tab on the home feed, one flip removes the shadow host, the strip, the Cards button and the deck tab from **both**, each first assertion budgeted at **1 s** from the write. Both pages keep the `__saSameDocument` marker (no reload) and the video's `currentTime` is still where it was. The home feed is opened **last**, so in Chromium it is the foreground tab and the watch page is the background one; what the pair proves is that one of the two is in the background at the moment of the flip and **both** are asserted afterwards — so an implementation that only cleans the active tab fails here. |
| toolbar-toggle › switched off, the page is YouTube’s own again: our stylesheet is gone and YouTube’s captions are back (AC-98) | The page-level styles are asserted **present first** (`say-again-subtitle-styles`, and `sayagain-hide-native-captions` dimming the native line to `opacity: 0`), then both are `document.getElementById` → `null` after the flip, the native caption window computes back to `opacity: 1`, and YouTube's own line ("Hello there general Kenobi") is visible. This is the criterion with teeth: a surviving native-caption hide leaves the user with **no subtitles at all** while SayAgain is off. A sweep for anything of ours left in the page's own DOM (`say-again-ui`, `[id^=say-again]`, `[id^=sayagain]`, `[data-sayagain-strip]`, `[data-sayagain-ctrl-host]`) must come back empty. |
| toolbar-toggle › a YouTube page opened while it is off shows nothing at all — and never flashes it first (AC-98) | Flag seeded `false`, then the page is opened **by hand** (not via `openWatch`) so an `addInitScript` recorder is installed before the document exists. It records **insertions** from the MutationObserver's own records — not the DOM at callback time, which would already be clean again after an add-and-remove inside one task — so a mount that appeared and retracted is caught, which a check made only after a long wait cannot distinguish from "never appeared". Asserted after **6 s**, past the DD-20 hard-timeout backstop. The recorder then **proves itself in the same page**: switching on must fill it, or the emptiness meant "the detector is blind" rather than "nothing appeared". |
| toolbar-toggle › turned back on after browsing while off, it lands on the page the user is on NOW (AC-98) | Off on `?v=VIDEO_A`, then two in-page navigations while off (another video, then the home feed), then on → the **home feed's** right-edge tab appears and the watch page's Cards button does **not**, in the same document. The trap is remembered state: an implementation that restores the surface the tab had when it was switched off passes every other test in this file. |
| toolbar-toggle › switching it off destroys nothing: the cards and the open deck come back untouched (AC-100) | Three seeded cards (`makeCards(3)`) and `deck_open: true` before the flip; while off, `local:cards` still holds all three ids and `local:ui` still says the deck is open; after flipping back on the deck is open again **with no click**, and two of the three cards ("seeded phrase 1" and "seeded phrase 3") are asserted on screen. Off decides what is *shown*, never what is *kept*. |
| toolbar-toggle › the toolbar icon says which state it is in: an OFF badge and a matching tooltip, both ways (AC-99) | Read back through the real APIs from the service worker (`readActionState`): on → badge `''` + `SayAgain is on — click to turn it off on YouTube`; off → badge `OFF` + `SayAgain is off — click to turn it on`; and back. Both directions, because an indicator that only ever turns on is half an indicator. The expected strings are taken from UX-DR-23, not from the source, so a change to the user-facing copy has to be a decision. |
| toolbar-toggle › the built extension declares a clickable toolbar action — an action key, and no popup on it | Reads `.output/chrome-mv3-e2e/manifest.json` and asserts an `action` key exists carrying **no** `default_popup`. That is exactly the condition Chrome uses to decide whether `onClicked` fires at all, so this one cheap check catches the configuration regression that would silently kill the whole feature with nothing else failing. |

**Not automatable here (DEV_RULES §10).** Four things this spec deliberately does not claim:
- **The physical click reaching `onClicked`** (`DW-84`). Playwright cannot click browser chrome
  and the only synthetic route is an internal binding, so the hop from the icon to
  `toggleEnabled` is covered by a **manual step** — click the icon, watch an open YouTube tab
  empty — plus the manifest assertion above, which guards the configuration half of it. Every
  "within one second" here is therefore measured from the storage **write**, not from the click.
- **AC-99's "survives a full browser restart"** — the harness launches a fresh persistent context
  on an empty profile directory for every test, so there is no profile to quit and reopen. What
  *is* proved here is that the flag lives in `chrome.storage.local` (the specs read it back
  through the service worker); that this storage area survives a restart is Chrome's contract,
  not ours. Manual step: switch off, quit Chrome completely, reopen.
- **AC-99 after a restart or a service-worker eviction** — nothing in Playwright can suspend
  and revive an MV3 worker on demand, so the re-projection at every worker start is not
  drivable here, and the two halves of it are worth separating rather than merging into one
  claim. What IS covered automatically is that the projection is **idempotent**: the unit test
  over `applyActionState` against a fake `ActionSurface` ("can be re-applied any number of
  times") shows that applying the same state again is no worse than applying it once. What is
  **not** covered by anything automated is that the worker actually re-projects **at start** —
  that is a single line at the end of `defineBackground`, and entry points are not loaded by the
  unit runner at all. It rests on a **manual step** (leave the browser idle until the worker is
  evicted, or quit and reopen it, then look at the icon), in the same family as `DW-84`.
- **Badge legibility** — a pixel judgement, manual by nature.

AC-98's *click origin* (a click made from a non-YouTube tab) is likewise part of `DW-84` — but
its consequence is covered above rather than missing: every flip in this file is written with no
tab involved at all, and the two-tab AC-98 test keeps two YouTube tabs open — one of which is in the
background at the moment of the flip — and asserts **both** are emptied, so a flip that only
reaches the active YouTube tab fails here.

Also covered elsewhere, on purpose: `toggleEnabled`'s serialization under two concurrent clicks,
the `true` default, `applyActionState` against a fake `ActionSurface`, and `targetSurface`'s
truth table are **unit tests** — none of them is observable from a browser, and the first is not
reproducible here at all.

### Anonymous product analytics — the transport — `analytics.spec.ts` (DD-32, SRS §4.19)
The client half of AC-101…AC-109: one seam, a durable queue, a drain in the background
worker, an anonymous install id, and the goodbye page the browser opens on uninstall. The
extension ships **no vendor SDK, no vendor key and no new browser permission** — every
event goes to `POST /a/e` on the origin already in `host_permissions`, and the backend
re-applies the allowlist, stamps `environment` and forwards.

**What this file is about, and what it deliberately leaves to the events track.** Since
the eleven events were wired at their real call sites (SRS §4.19), one
capture-and-save legitimately raises `session_started`, `phrase_selected` and
`phrase_saved` of its own. **None of the transport tests has an opinion about how many
events a capture raises** — that is the events track's question, and a transport test that
asserted the whole array would go red the next time a call site is added, which teaches
people to edit assertions rather than read them. So:

- **The loop test seeds nothing.** The transport wires one call site for itself — `trackError` —
  so the first test makes our own backend answer a translation with a body that breaks the
  contract, and follows the resulting `error_occurred` from the queue on disk to the
  ingest route. It is a real condition, a real event and a real delivery, end to end.
- **The transport tests plant their own events** (`seedAnalyticsQueue`), because batching
  and an outage need events under the test's control — `trackError` is bounded per code
  per worker lifetime (measured: it stops counting a given code after the third raise,
  2026-08-02), so it cannot simply be pressed again. **A planted event carries a value no
  real capture produces** (`days_since_install`/`word_count` = `4242`) and each test picks
  exactly those back out with `isSeeded`. What they assert is that the planted events
  batched, survived, or were dropped — never what the array as a whole contained.
- **One exception, and it is about an event rather than the transport**: the
  selection-counting test below. It is here because it is a counting trap of the same
  family — invisible on screen, visible only in the numbers, months later.

**The wire gained a per-event `uuid`** (transport commit `f69928f`): a dedup key minted
where the event is raised. The file pins the difference between that and a second identity
— every real event has its own, they are all different, and none is the install id — and
uses it to count *distinct raises* without double-counting a drain that has a copy in
flight and a copy still on disk. A planted event carries none, which is how `isSeeded` and
`uuid` end up being two independent ways of telling planted from real.

**What drains the queue, and why it is a Save.** DD-32 drains at every worker start, at the
end of every sync pass, and on a retry alarm armed only when a drain left work behind. A
save is the wake the product was going to make anyway (the outbox watch runs a pass the
instant an op is enqueued), so every drain here is triggered by **saving a phrase** — a
real user action, not a nudge to an internal. It also means every drain test asserts the
thing AC-107 cares about most for free: the save still saved.

**The goodbye page under test is the REAL page.** Unlike the review-player relay — where a
look-alike is unavoidable because the real thing drives a YouTube embed — the uninstall
page is plain static HTML, one stylesheet and one script with no third-party anything. So
`fake-backend/server.mjs` lifts the three assets and the CSP value **out of
`packages/backend/src/http/routes/goodbye.ts` as text** and serves those bytes; the two
`${…}` holes in the script are re-bound to the answer list (read back out of the real
HTML's `data-reason` attributes) and to the install-id pattern (written from the public
interface, not imported). A hand-written replica would have made these assertions
circular — they would prove the *harness's* page has no `<input>`, which nobody was
worried about. If those constants are ever renamed the extraction throws and every
goodbye test fails loudly with the reason.

**The one invariant that extraction rests on is now CHECKED, because it bit.** The slice
runs from the first backtick after the constant's name to the next one, so a backtick
*inside* `GOODBYE_SCRIPT` truncates the script — and a truncated script is still a
perfectly valid template literal, so nothing noticed: the browser said `Unexpected end of
input` and it cost a whole e2e run to trace back to the harness (2026-08-02, found by the
implementation stage). The loader now refuses to serve a cut asset and names the cause —
the HTML must end in `</html>`, the CSS in `}`, and the script must actually **parse**
(`new Function(script)`), which is the only check that catches the script case. A failure
answers `500` with that message and logs it on the fake backend's stderr, and each
spec asserts the `200` before it reads the DOM, so the failure points at this file
instead of at "heading not found". The source carries the matching note beside the
template.

**The id is in the URL FRAGMENT, and that is a testable property rather than a promise.**
`GET /goodbye.html#id=<install id>`: a fragment is never sent to the server, so the id is
not in the request line and therefore not in the access logs — but the bigger half is that
under `?id=` we would learn the install id of everyone who so much as **opened** the page,
including somebody who read the question and closed the tab. Under `#id=` the id reaches
us only in the body of `POST /a/uninstall`, and only if the person chooses to answer. The
harness records every `GET /goodbye.html` request line (`goodbyeRequestLines`), which is
the one place that claim is observable at all.

| Test | Verifies |
|---|---|
| analytics › our own backend answers a translation with nonsense: the user sees a quiet notice, and a bare code reaches our analytics endpoint | The whole loop with **nothing seeded**. `translate: 'malformed'` (200, no `translation` field) → the popup shows the ordinary non-blocking "Translation unavailable" (AC-107: a broken contract is not a different experience), the `error_occurred` is in `local:analyticsQueue` **before any drain has had a reason to run** (AC-106's first half — durable first is what makes an eviction survivable), a real Save drains it, and it arrives carrying `props` of exactly `{ code: 'backend_contract_mismatch' }`. Then the same claim made bluntly over the whole wire: `Kenobi`, `youtube.com`, `localhost`, `http` and the video title are all absent from everything sent (AC-101, AC-102). The event COUNT is deliberately not asserted — the harness's drag-select settles over one to three mouse passes, so one selection produces one to three mismatches. |
| analytics › two separate batches carry the same anonymous install id — once per request, never on an event | Two **planted** events leave in **one** request whose top-level keys are exactly `install_id` + `events`, in the order they were queued — that is what "batch" means here, and it is asserted by picking them out rather than by counting the array. The per-event check then runs over the batch's REAL events too, which makes it the strongest thing in the file: no field on the wire outside `at`/`name`/`props`/`uuid`, and no `install_id`, `distinct_id` or `environment` in `props` — the id is attached at the batch, which is the difference between an anonymous transport and a queue full of identities. The `uuid` is pinned as a dedup key and not a second identity (one per event, all different, never the install id). Then a second capture on a second video produces a further request, and **every** request carries the same id: the identity is the device's, not the batch's (AC-103, AC-109's client half). |
| analytics › one native caption capture counts as ONE selection, even though the Save click re-fires the same mouseup | The counting defect that is invisible in review and shows up months later as a conversion rate nobody trusts: the native capture path leaves the browser's text selection in place, so the document-level `mouseup` fires again on the **Save** click, sees the same words still highlighted, and raises a second `phrase_selected` ~87 ms later with identical properties — every saved native capture counted twice, and the selected → saved funnel reporting roughly **half** its real conversion. Driven by `dragCaptionOnce`, deliberately not `selectCaption`: that helper re-drags until the selection matches the whole line, and a re-drag over a partial-but-real selection is a second genuine gesture raising a second genuine event, which would make any count meaningless. The one retry kept is the one that cannot corrupt a count — a drag that selected **nothing at all** never opened the popup and never raised anything (without it a missed headless drag spent the dialog wait's full 30 s and then failed, a harness flake wearing a product failure's clothes). Counted past the 87 ms window, across queue **and** wire, de-duplicated by `uuid`. **The counter then proves itself in the same page**: moving the clock makes an identical second drag a genuinely new selection (same words, different moment), the count must reach **two** — so the one above means "de-duplicated", not "detector blind", and the guard is pinned as not over-reaching into "the learner looked at the same line twice". |
| analytics › the install id is not an account fact: signing out leaves it exactly where it was | AC-103's trap, named by DD-32 itself: `performSignOut` clears the session, the card cache, the profile cache and the outbox, and the day somebody adds the analytics items to that list is the day the id stops being an install id. A real sign-out through the panel account menu → the card cache is gone (proof the sign-out happened) and `local:installId` is unchanged; the id is also absent from `local:settings`, the record that syncs to the cloud profile. |
| analytics › the client cannot label its own events: `environment` is whatever the server is configured with | AC-109, driven at the endpoint with **no extension in the picture**, because the claim is about a caller we do not control — the route is public and unauthenticated by design. A body carrying `environment: 'prod'` (top level *and* inside the props) still records `dev`; re-configuring the backend to `prod` and re-posting the same forged body records `prod`. The value tracks the server's configuration, never the request. |
| analytics › with analytics unconfigured on the backend, nothing on screen changes and the client cannot tell | AC-105 — the state the store build is in until a key is set, and the state a developer running the stack without one stays in. `analytics: 'unconfigured'` → the phrase saves, the translation arrives, no "Server problem" and no "Offline"; nothing is forwarded; and yet the client behaves exactly as in the configured case: the planted events are **dropped** from the queue rather than retried, the ingest count then **stops moving** across a further 3 s (no retry into a hole — counted as "stops climbing" rather than "exactly one request", because a capture raises its own events and how many drains carry them is not what this is about), and no page-side console error mentions analytics. |
| analytics › while the analytics endpoint is down a save still saves, and the events wait rather than disappear | AC-106 + AC-107 from both sides at once. `analytics: 'unavailable'` (503) → the save is untouched, including its on-screen "Saved!"; the drain really tried (the ingest count moves) and really failed (nothing forwarded); **both** planted events are still on disk, in the order they went in. Then the backend returns, the next save carries them out, and they leave the queue. A transport that treated a 503 as "sent" would pass every other test in this file and lose every event of every outage. |
| analytics › no new browser permission: the built manifest asks for exactly what it asked for before | AC-104, and the acceptance test DD-32 names for its own central decision. Reads `.output/chrome-mv3-e2e/manifest.json`: `permissions` is exactly `alarms`/`identity`/`scripting`/`storage` and `host_permissions` exactly `*://*.youtube.com/*` + the backend origin. Plus a sweep for `posthog` anywhere in the manifest. A new host entry on a published item **disables the extension for every existing install until each user re-accepts it**, which is why this cheap read is worth a test of its own. **`scripting` joined the list in `batch/fresh-install` (DD-34) and does not weaken this test:** AC-104 is about the permission WARNING a new entry raises, Chrome attaches none to `scripting`, and no host was added — the `host_permissions` half is untouched and is the half that carries DD-32's decision. |
| goodbye › it asks one question, offers a fixed set of answers, and gives nobody anywhere to type | AC-108 on the real page's bytes, in a real browser, at `/goodbye.html#id=<the minted install id>`: the heading, the one question, exactly five answer **buttons** with their exact labels — and **zero** `input`, `textarea`, `select` or `contenteditable` anywhere. That absence is the enforcement, not the courtesy: a page with nothing to type into is a route that cannot receive prose and therefore cannot receive a leak. The visible text also contains no "email", no "@", and not the id itself. |
| goodbye › one tap records the reason against the anonymous id and thanks the person | One click → the thank-you is shown and the question is hidden **immediately and unconditionally** (this is the last screen we ever show somebody, so it is never a spinner and never an error), and `POST /a/uninstall` receives a body whose keys are exactly `install_id` + `reason`, with the id — which got here in the answer's BODY, having never been in a request line — and one enum value. Nothing else has a way into that body. |
| goodbye › opening the page tells us nothing: the id is in the fragment, so only an answer sends it | The property the fragment buys, as a person meets it. Somebody removes SayAgain, reads the question and closes the tab: the address bar really does carry `#id=<uuid>` (the page can read it), and the server's recorded request line is **`/goodbye.html`** — not "no `id=`" but no query string at all, so a future parameter cannot creep back in beside it unnoticed — and nothing is ever recorded against them. Then the case that follows from the fragment rather than from any clause of AC-108, which says nothing about it: a person who arrives with **no fragment at all** (a bookmark, a shared link, a browser that dropped it) still gets the question and the same five answers rather than an error, is still thanked for tapping one, and **nothing is recorded** — an answer we cannot attach to an install is not an answer. |
| goodbye › it lets nobody frame it — its own policy, not the review relay’s YouTube one | AC-108: the served `Content-Security-Policy` contains `frame-ancestors 'none'`, contains neither `youtube.com` nor `frame-src`, and does carry the `form-action 'self'` / `connect-src 'self'` a page that takes an answer needs and the relay has no use for. Plus `Referrer-Policy: no-referrer`, because the id is in our own URL and must not be handed onward. |

**Also covered elsewhere, on purpose.** Four things this file deliberately does not duplicate:
- **The allowlist as a rule** — that a caller passing a phrase, an `Error` or an unlisted key
  produces an event *without* it (AC-102's "even for a caller that tries") is a property of the
  pure `scrubProps` function and belongs to its unit test. It is not observable here for a
  concrete reason: **no wired call site passes an unlisted property**, so there is no caller to
  misbehave, and making the fake backend re-implement the scrub would only prove the harness
  scrubs. What e2e *does* observe from outside is the one case that exists — `error_occurred`
  reaching the wire with nothing but its code, raised beside a translation and a URL.
- **The second enforcement, on the server** — `packages/backend/src/services/analytics-service.test.ts`
  owns the allowlist re-application, the `environment` stamp and the unconfigured/failing paths;
  `packages/backend/src/http/routes/analytics.test.ts` owns the 204-in-every-case contract and the
  `install_id` / batch-size guards. The fake backend mirrors only the `environment` rule, the way
  `/cards/bulk` mirrors the real limit backstop, so a spec has something to assert against.
- **The goodbye page's real headers** — that the real Hono route *attaches* the CSP, the
  referrer policy and `no-store` is `packages/backend/src/http/routes/goodbye.test.ts`. What is
  proved here is the page's real bytes behaving in a real browser: the click, the post, the
  thank-you.
- **AC-110, the queue's single writer** — that raising an event outside the worker produces one
  message and **no storage write**, and that the worker is what appends, is
  `src/lib/analytics/single-writer.test.ts`. Nothing here can see it, and not for a harness
  reason: the transport track wired no content-script call site, so in this suite every event is already the
  worker's own, and a spec would be watching the one context that is *allowed* to write.
  `src/lib/analytics/one-writer-boundary.test.ts` covers the other half — that no future call site
  imports the queue, the session record or the install identity from outside the worker — by
  reading the source, which is the only way to assert a boundary rather than a behaviour.

**Not automatable here (DEV_RULES §10).** Five gaps, each with where it is covered instead:
- **The uninstall itself → `DW-90`.** Playwright cannot uninstall an extension and cannot click
  browser chrome, and `chrome.runtime` exposes **no getter** for the uninstall URL —
  `setUninstallURL` is write-only, so the registration cannot be read back from the service
  worker either. That the worker *registers* the right URL — `#id=<install id>` in the fragment,
  escaped, with nothing beside it — is `src/lib/analytics/uninstall-url.test.ts`, over the
  extracted `registerUninstallUrl` the entrypoint calls; that the page at that address behaves is
  the three specs above, which build the URL themselves from the stored `local:installId`. The
  fragment is why that unit test earns its keep: `#id=` → `?id=` is a one-character edit that
  passes every other test in the repo and makes a **published** privacy-policy sentence untrue,
  and no browser can be asked what we registered. The link between
  them — Chrome firing its uninstall path and opening what we registered — is covered by
  **nothing automated**, and is a manual gate in the same family as `DW-84`: remove the extension
  from `chrome://extensions`, watch the tab open, check the id in the address bar against storage.
- **AC-106's actual eviction.** Nothing in Playwright can suspend and revive an MV3 worker on
  demand. What is proved here is the property that makes an eviction survivable — the event is in
  `chrome.storage.local` *before* anything is sent — and that storage survives a worker restart is
  Chrome's contract, not ours.
- **The queue's cap and its lossy end.** `ANALYTICS_QUEUE_MAX` (200) and "drop the oldest" need
  201 events and a full drain cycle to observe; that is the repository's own unit test, and forcing
  it here would be a slow proxy for a pure function.
- **`environment` reaching PostHog.** No third party is contacted by anything in this repo's test
  suites. The forwarder is `packages/backend/src/providers/posthog-provider.test.ts`.
- **Exactly-once delivery — which is deliberately not promised.** SRS §4.19 and DD-32 both call
  the transport **lossy and at-least-once, de-duplicated at the vendor** on each event's `uuid`;
  "at-most-once" was an earlier draft's name for it and both documents now say it was wrong. Two
  separate things live under that heading and only one of them is still true of the code:
  - **Overlapping drains no longer duplicate anything, and that is fixed rather than tolerated.**
    This harness did observe the same batch forwarded twice on 2026-08-02 — two seeded events,
    four forwarded — when the recovery drain and the queue's retry alarm overlapped. That was a
    defect and it was fixed in this batch (`6506029`): the flush is single-flight, so a second
    trigger during a drain returns instead of cutting the same head of the queue again. It is
    pinned in `src/lib/analytics/drain-single-flight.test.ts`, whose subject is that two
    overlapping flushes produce **one** request — not here, because an e2e assertion on it would
    pass or fail on alarm timing, and a red that comes and goes teaches people to re-run instead
    of read.
  - **At-least-once remains, for a reason nothing in this repo can remove.** A `204` lost on the
    way back, or a browser killed between that answer and the client's own dequeue, leaves an
    already-accepted batch on disk and it is sent again. That is the correct behaviour — dropping
    on an ambiguous answer would lose events in exactly the same window — and what removes the
    double count is the stable per-event `uuid`, applied by **PostHog**. It is pinned nowhere on
    purpose: we have nothing to test somebody else's idempotency with, and depending on it is
    recorded as `T-70` rather than assumed.

  The outage test therefore asserts the criterion nobody disputes — after an outage, no event was
  lost.

### Anonymous product analytics — the eleven events at their call sites — unit tests + `analytics.spec.ts` (DD-32, SRS §4.19)
The other half of the section above, and the half `analytics.spec.ts` points at when it says
the transport tests have no opinion about what a capture raises. **Most of it is not e2e at
all**, and one structural fact explains nearly every gap below: **where an event is raised
decides whether anything can prove it.**

- `phrase_saved` and the four review events are raised from **Pinia stores**, which unit
  tests reach directly. Those five are the best covered of the eleven, and that is not a
  coincidence — `phrase_saved` was moved out of `App.vue` into `stores/phrases.ts` for
  exactly this reason.
- `phrase_selected`, `phrase_replayed` and `subtitles_unavailable` are raised from **Vue
  single-file components**, which this project does not unit-test (`A-08`).
- `subtitle_conflict_detected` is split between a component and the **content-script
  entrypoint**, and `session_started`'s trigger — the surface declaration at the mount
  commit — is in that entrypoint too. No entrypoint in this repo has a unit test.
- `error_occurred` is raised from all four kinds of place at once, so it is covered
  unevenly and its row is broken down by code.

**Every row names the test that carries it, and nothing is inferred from a test's
intent.** That discipline is not decorative here: this map once claimed a unit test for
`setUninstallURL` that did not exist, which made an uncovered criterion read as covered and
left a published privacy claim resting on it. **An absent row and a covered criterion look
identical to a reader; "nothing covers this" does not.** Four of the eleven rows below are
therefore an admission rather than a claim.

| Event | What is asserted, and where |
|---|---|
| `session_started` | **The rule is covered thoroughly; the trigger is covered by nothing.** `src/lib/analytics/session.test.ts` pins the pure decision: the window is thirty minutes named in one place, ten remounts a few minutes apart are ONE session and not ten, activity every twenty-nine minutes keeps one session alive all day, a lunch break starts a second, and a stored timestamp in the future or at the epoch does not invent one. `src/lib/analytics/track.test.ts` ("only a context that declared a surface may open a session") pins the worker's half: a surface-declaring context's first event opens a session **ahead of** it carrying `surface` and `days_since_install`; a second event inside the same half-hour does not; the background worker never opens one and does not stamp activity at all, so a background sync pass is not a person using SayAgain. **NOT covered: that anything ever declares a surface.** `content/index.ts`'s `mountUi` calls `setAnalyticsSurface(surface)` at the mount commit, and entrypoints have no unit tests here. Every e2e assertion that *names* `session_started` is over a **planted** event (`isSeeded`), never one a real mount raised; the one assertion that does look at real events — `analytics.spec.ts`'s "the capture raised no events of its own — has A2 regressed?" — is satisfied by `phrase_selected` and `phrase_saved` alone. So delete that single line and every test in this row still passes while the product opens no session at all, which is the whole retention metric. |
| `phrase_selected` | **Covered end to end for the native caption path only.** `analytics › one native caption capture counts as ONE selection, even though the Save click re-fires the same mouseup`: one real drag on a real fixture yields exactly one DISTINCT event (de-duplicated by `uuid` across the queue and the wire, counted past the ~87 ms window in which the duplicate would land), carrying `source: 'native'` and the caption's real `word_count`; and a genuinely new selection of the same line at a different moment reaches **two**, so the one means "de-duplicated" rather than "detector blind". **NOT covered:** `source: 'strip'` (a drag on the rolling strip — the strip specs never look at analytics), the deck-replica exclusion (reopening a saved card is a replay and must raise nothing), and the `has_per_word_timing` / `native_language_set` properties. All four decisions live in `App.vue`'s `selectedPhrase` watcher (`A-08`). |
| `phrase_saved` | **The best-covered of the eleven, and deliberately so** — it is the number the feature is judged on, which is why it is raised in `stores/phrases.ts` and not in a container. `src/stores/phrases-analytics.test.ts`: one card reaching storage counts once, a second save counts once more; the five named properties and **only** those; a word count that survives a selection spanning two caption lines; the language a card waits for while its translation is still on the way; that it counts only once the write has LANDED rather than while it is in flight; and that it still counts when only the CLOUD queue fails, because the card is on disk. The silences are asserted too — a write that failed, a save the free limit refused, a deck loaded at start-up, the deck replaced by the cloud copy, a delete, and the AC-67 language back-fill each count nothing. `src/lib/sync/cloud-paths-analytics.test.ts` closes the worst of them: ninety cards going up at first sign-in raise nothing, nor does the sign-in re-upload pass, nor delivering a queued card to the cloud, nor pulling the cloud deck back down. |
| `phrase_replayed` | **Covered by nothing.** All six surfaces are raised from components — `App.vue` (`capture_popup`, `capture_loop`, `deck_same_video`, `deck_cross_video`), `RollingSubtitles.vue` (`strip_line`), `ReviewPlayer.vue` (`review_card`), `DashboardApp.vue` (`deck_same_video`) — so no unit test reaches them (`A-08`), and no spec asserts the event. The behaviour *around* each is well covered (`strip.spec.ts` for the line replay, `deck-replay.spec.ts` for both deck arrivals, `review-player.spec.ts` for the review card), so what is unproved is narrow and specific: that each raises its event, **once**, under the right surface name, and that the review card's automatic first pass raises **none**. **`deck_cross_video` is not a live-YouTube matter and must not be filed as one** — it is raised on the destination page after the full reload, in `armPendingReplay`, and `deck-replay.spec.ts` already drives exactly that reload twice (the watch-page arrival and the dashboard one) against local snapshots. The gap is a missing assertion in a spec that already exists. |
| `review_session_started` | `src/stores/review-analytics.test.ts`: silent when a person only opens the start screen, raised once when they actually start, silent when the sheet lands on "all caught up"; the three named properties and only those; and `days_overdue` pinned as **whole days floored** — a card half a day late counts as `0`, one that came due seconds ago is `0` and never negative, and the number describes the MOST overdue card rather than the first one in the list. `src/lib/review/review-session-analytics.test.ts` runs the real composable both surfaces share and pins it at one, not one per layer. |
| `review_card_rated` | `review-analytics.test.ts`: one event per rating, never two and never none; nothing when a rating arrives with no session running; each of the four real rating names reported as itself; `position_in_session` numbering the card that was JUST rated rather than the one that comes next (the store has already advanced by the time the event is built); the schedule the rating PRODUCED rather than the one it replaced; and the four named properties only — no card id, no phrase. `review-session-analytics.test.ts`: one rating through the real wiring produces one event, not one per layer. |
| `review_session_completed` | `review-analytics.test.ts`: raised once the summary is reached; the breakdown as **four flat numbers** with no `tally` object (a nested one is dropped in full by the allowlist, so the summary would reach the vendor with no breakdown at all); the five named properties only; and every rating accounted for, including a card answered Again and then Good. `review-session-analytics.test.ts` pins started-once / completed-once / abandoned-never through the composable. |
| `review_session_abandoned` | **The trap this pair exists for, pinned from both ends.** `review-analytics.test.ts`: closing the summary after finishing does NOT also count as abandoning, and neither does the other door out of it — `close()` runs the same teardown as giving up, so a naive instrumentation makes every completed session an abandoned one too and then started ≈ completed ≈ abandoned and all three lie; giving up mid-session counts as abandoned and not completed; `cards_rated` says how far the person got; giving up before rating anything still counts once, with nothing rated; shutting the sheet twice does not abandon one session twice; and closing the start screen, or "all caught up", counts as nothing at all. `review-session-analytics.test.ts` repeats the first and third through the real composable. **Not covered, and not fixable here:** a page reload mid-session ends it with no event, because the store is deliberately ephemeral (SRS §4.17) — that shows up in the data as a start with no end, and is named in the criterion rather than papered over. |
| `subtitles_unavailable` | **Covered by nothing.** The settled verdict is a computed in `App.vue` (`A-08`) and no spec asserts the event. The *notice* it sits beside is well covered (`player-banner.spec.ts`, `subtitle-skeleton.spec.ts`) — but that proves the banner, and the two conditions are **deliberately different**: the event ignores the person dismissing the notice and ignores the banner's fixed priority, precisely so the count cannot depend on what else happened to be on screen. So the banner tests passing says nothing about this event, and `reason` (`no_tracks` vs `attempts_exhausted`) and `waited_ms` are asserted nowhere. |
| `subtitle_conflict_detected` | **Covered by nothing, both kinds.** `foreign_mutation` is sampled in `content/index.ts` at the routed navigation (flag on, our stylesheet gone), and entrypoints have no unit tests here. `asr_track_mismatch` is announced by the `world:MAIN` sniffer over the transcript channel and **constructed** on the isolated side in `App.vue`; `auto-captions.spec.ts` does drive the real sniffer's multi-audio track SELECTION on `youtube-watch-player-multiaudio.html` — the closest anything comes — but it asserts which track was chosen, not that the fall-through announced anything. The rule that makes that channel safe (the isolated side builds the event from its **own** literal and forwards nothing from `event.data`, because any script on the page can post on it) is asserted nowhere. |
| `error_occurred` | **Covered as a mechanism; uneven at its call sites.** *The seam and the list:* `src/lib/analytics/track.test.ts` — the event carries just the code, a code not on the closed list never reaches the queue as text, the same failure repeating in a loop cannot fill the queue, and one code exhausting its budget does not silence a different one. `src/lib/analytics/error-codes.test.ts` — every failure SRS §4.19 names is on the list, no duplicates, every entry a short `snake_case` label with no colon, slash, space or id-shaped digit run, every entry survives a scrub of `error_occurred` and nothing else does. *Three codes proved at a call site:* `backend_contract_mismatch`, end to end in `analytics.spec.ts`'s loop test (a real malformed answer → the queue on disk → the wire, `props` exactly `{ code }`); `outbox_enqueue_failed` on the **rating** path in `src/lib/review/record-review.test.ts` (an enqueue that rejects raises it, through `trackError` rather than the unbounded door, and neither the message nor the card id travels); and the review player's, next. *The review player:* `src/lib/review/player-failure-code.test.ts` pins the whole mapping — the three named reasons told apart, the four embedding-refusal player codes (101/150/152/153) to `review_player_embed_refused`, every other player code to the catch-all, an unrecognised reason to the floor of the list, never a value outside the list, and nothing from the reason string travelling with the code — and `review-session-analytics.test.ts` pins the wiring: a card dropping to text only raises a code from the closed list, nothing is raised while the player works, the reason text never travels (a URL inside it does not reach the wire), and it goes through the rate-bounded door rather than `track`. **NOT covered at their call sites:** `ui_mount_failed`, `navigation_watchdog_fired` and the content script's `enabled_flag_read_failed` (all in `content/index.ts`); `save_failed` and `delete_failed` (in `App.vue` and `DashboardApp.vue` — `phrases-analytics.test.ts` asserts the useful inverse instead: the store never manufactures a reliability event of its own, never reports the free limit as a failure, and never lets a storage error's text out); the phrases store's own three `outbox_enqueue_failed` sites (`save`, `remove`, the language back-fill — only their negatives are asserted); and `sync_pass_failed` / `merge_failed` / the worker's `enabled_flag_read_failed`, which belong to the transport track and live in `background.ts`. Those names do appear inside the seam, scrub and error-code suites — as **sample values**, which is not the same as anything asserting they are ever raised. |

**What is missing here is mostly unwritten, not unwritable — say so plainly.** Of the four
events above with no coverage, three (`phrase_replayed`, `subtitles_unavailable`,
`foreign_mutation`) are reachable by a spec that chose to assert them: the harness already
drives every gesture involved, and `deck-replay.spec.ts` already performs the cross-video
reload twice. Calling them "not automatable" would be the comfortable answer and the wrong
one. What is genuinely out of reach here:

- **Any event raised from a Vue single-file component, at unit level.** This is a project
  rule (`A-08`), not a harness limit, and it is why eight of the eleven have no unit test
  under them. The remedy that worked was structural rather than a new kind of test:
  `phrase_saved` moved out of `App.vue` into `stores/phrases.ts` **because** a number the
  whole feature is judged on cannot rest on a layer nothing can assert. The same move is
  available to the others and has not been made.
- **`asr_track_mismatch`'s real cause** — a genuinely multi-audio YouTube video whose ASR
  tracks cannot be matched to the audio being played. A spec *could* stage the fall-through,
  because `youtube-watch-player-multiaudio.html` mocks the caption/audio JS API; whether
  YouTube's real API ever produces that shape is live territory (`live/README.md`), and a
  fixture answer would only prove our own guess about it.
- **`foreign_mutation`'s real cause** — another extension removing our stylesheet. Nothing
  here can install a second extension; a spec could delete the element and drive a
  navigation, which proves the detector but not that the signature belongs to a rival.

### The tab that was already open when SayAgain arrived — `install-activation.spec.ts` (DD-34, AC-111)

Chrome injects a `content_scripts` entry only into documents that **begin loading after** an
install or an update, so a YouTube tab the user was already watching held **none** of our code —
no strip, no deck tab, no capture, and no storage watch, which is why flipping the toolbar switch
in that tab did nothing either. Since DD-34 the background worker injects every declared content
script into every already-open matching tab, **`MAIN` world before `ISOLATED`**, with the file
list, the worlds and the match patterns read from `runtime.getManifest().content_scripts`. **This
feature touches no backend**, so nothing was added to `fake-backend/server.mjs` for it.

**There are TWO triggers, and this file exercises neither of them.** The first is
`runtime.onInstalled`, filtered to the reasons `install` and `update`. The second — added
2026-08-07, after re-enabling the extension from `chrome://extensions` turned out to fire **no
`onInstalled` at all** — is **the first worker start of an enable session**: every worker start
calls the same routine, and a once-per-enable-session claim in `session:` storage
(`session:activationClaimedAt`) is what stops the roughly-once-a-minute MV3 worker revivals from
re-injecting into a tab that already holds a live content script. Its decision logic is
**unit-tested**, in 60 cases beside `src/lib/install/activate-once.ts` and
`src/lib/storage/activation-claim-repository.ts`: one activation per enable session however many
worker starts, the two triggers never both running in either ordering, the claim taken before the
work, the grace delay that lets the lifecycle event name the reason, and nothing ever rejecting.

**What this spec proves, and what it deliberately does not.** It does **not** test the trigger:
`runtime.onInstalled` cannot be dispatched from a test and Playwright can neither install nor
update an extension (`DW-90`), so "the event fires and carries `install` / `update`" is a manual
step (see below). What it proves is the **consequence** — the spec drives the real
`chrome.scripting.executeScript` from the service worker, `MAIN` first, with the file list read
from the extension's **own manifest** (never a hardcoded path list, or a WXT output rename would
inject nothing and the spec would keep passing). The seam's logic — the ordering, the
match-pattern union, a tab with no id, per-tab failures, the counts — is **unit-tested** beside
`src/lib/install/activate-open-tabs.ts`, and the built-manifest assertions live with the
build-target acceptance checks; neither is repeated here.

**Why the file exists at all, in one sentence:** the single-interface guarantee after an update is
**WXT's** content-script invalidation handshake, not ours — the new context posts a window
message, the older instance matches it by entrypoint name and invalidates itself, and
`createShadowRootUi`'s `onInvalidated(remove)` runs the Vue teardown (`app.unmount()`) **before**
taking the host out of the document. That order is load-bearing: `RollingSubtitles`'
`onBeforeUnmount` is what removes the page-level `<style>` elements hiding YouTube's own caption
line, so a host removed *without* it leaves the viewer with YouTube's captions hidden and nothing
of ours drawing them. DD-34 rejected a DOM sweep for exactly that reason and accepted a
dependence on a WXT internal **on condition that a test, not a comment, answers for it**.
Fixture: `youtube-watch-player-cards`.
| Test | Verifies |
|---|---|
| install-activation › an update lands in the open tab: one SayAgain interface, YouTube's own captions handed back, and a phrase can still be saved | With the strip live (so `sayagain-hide-native-captions` really is in the page — there is something to orphan), the worker injects both scripts into the tab. Then: the arriving UI is waited for **by its own evidence** (a host that is not the one marked before the injection — a bare count is satisfied by the gap between the old one leaving and the new one arriving, and would stay green through a doubled UI), and `say-again-ui` is then exactly **1**; both adapter-owned hide sheets (`sayagain-hide-native-captions`, `sayagain-hide-skip-ahead`) are **gone** and YouTube's own caption line is visible again; the gate-owned `say-again-subtitle-styles` is present exactly **once** (zero is a real hazard — the retiring instance removes it by id while the arriving one injects it by id); and the survivor is **alive**, not a corpse: the deck badge reads the seeded count out of storage and a real drag-select → Save writes a third card. |
| install-activation › the activated tab holds ONE sniffer, not two: a caption response still arrives once, and the strip draws it | The `MAIN`-world sniffer is page JavaScript, so an update kills none of it and a second copy would wrap its own `fetch` wrapper. After the injection (the second copy), `window.__sayAgainSnifferProtocol` reads `sayagain-sniffer/1` and **one** routed `/api/timedtext` response produces exactly **one** `timedtext-body` message — the count of those messages IS the number of sniffers. Two would mean two `request-auto-captions` handlers with separate in-flight guards, i.e. two overlapping off→on caption toggles on one video (a visible flicker of YouTube's own CC button). The strip then draws that transcript, which is the other half: the surviving sniffer is a **working** one, so deferring to it costs the tab nothing. |
| install-activation › a tab that is not YouTube is left alone — the worker never injects into it | A second tab on the fake backend's own origin (its `/__test/health`, not the goodbye page, which records every request it gets). The tab query returns **one** tab, one is injected, and the other page holds no `say-again-ui` and none of our styles. This is **Chrome's own match-pattern filtering**, which no unit test can stand in for: the seam's union of `matches` is asserted beside the module, but whether the browser then hands back only the matching tabs is the browser's answer, and this is where it is read. |

**Proved to bite (three mutations, run against this spec).** A green test here would be worse than
none, so each assertion was made to fail on purpose: severing WXT's handshake in the built bundle
(`stopOldScripts` returning early) → `say-again-ui` **Expected: 1, Received: 2**; removing the Vue
teardown (`onRemove` no longer unmounting — the DOM-sweep model) → `sayagain-hide-native-captions`
**Expected: 0, Received: 1** *while the host count still passed*, which is exactly the failure a
counting-only spec would have slept through; removing the sniffer's marker guard →
`timedtext-body` messages **Expected: 1, Received: 2**.

**Not automatable here (DEV_RULES §10).** Three things this file does not claim:
- **That `onInstalled` fires, and carries `install` / `update`** (`DW-90`). Nothing in Playwright
  can install, update or reload an extension, and the reason set is the browser's. **Manual step:**
  open a YouTube video, then press **Reload** on the unpacked extension at `chrome://extensions`
  (that reports `update`) and switch back to the tab **without reloading it** — the strip and the
  deck tab must appear within a couple of seconds, capture must work, and the playback position
  must not have moved. Ten seconds, and it is the one binding no automated test reaches.
- **That a disable → enable from `chrome://extensions` activates the open tabs** — the second
  trigger, and the case that sent this item back from a checkpoint. Playwright cannot toggle an
  extension off and on any more than it can install one (`DW-90`), and the mechanism it rests on is
  the browser clearing `session:` storage on that toggle, which is a fact about the browser rather
  than about our code. Note what makes this one different from the `onInstalled` step above: it is
  **not** merely un-dispatchable, it is un-*reachable* — the harness loads the extension with the
  browser and never changes its enabled state, so nothing here observes the claim path at all
  beyond the incidental fact that every one of these runs takes the claim once and no run
  re-injects. **Manual step:** with a YouTube video open and loaded, switch SayAgain **off** and
  then **on** from its card at `chrome://extensions`, and return to the tab **without reloading
  it** — the strip and the deck tab must appear within a couple of seconds and a phrase must be
  capturable. Then leave that tab alone for five minutes: MV3 evicts and revives the worker roughly
  once a minute, and the interface must **not** blink or remount even once, which is the half of
  this that a wrong claim would break.
- **A tab activated mid-ad.** The caption auto-enable deliberately holds off for the whole ad (up
  to ~120 s; a measured pre-roll ran 75 s — DD-16), so the deck and capture-from-native-captions
  are there at once but the **strip is not**. Snapshot pages have no ads at all; that behaviour
  belongs to the live suite (`live/`), which DD-34 puts on its mandatory-run list for a second
  reason too: the sniffer's `fetch` patch is a replacement rather than a prototype patch, so a
  page script holding its own earlier reference to `fetch` would bypass it — and only real YouTube
  can answer whether it does.
- **A surviving-but-dead interface, synthesised exactly.** The liveness assertions above are not
  vacuous (a build whose app never mounts into the host fails them), but the harness cannot
  produce a state where the host count and the styles are all correct **and** the one remaining UI
  is a corpse: a real extension update is what invalidates a context, and that is `DW-90` again.

### A card saved during an in-flight sync — `hydration-chase.spec.ts` (DW-51, batch `batch/translate-cost-and-hydration` item C: AC-C.1 + **AC-C.4**)

| Test | Verifies |
|---|---|
| the phrase the learner just saved never disappears when the download lands | Signed in, the learner deletes a card (which starts a sync), and while `GET /cards` is **held open** by the fake backend they save a new phrase. When the download lands it carries a cloud list that has never heard of that phrase — and the card stays on screen anyway, because the pass re-reads the outbox and skips the overwrite (AC-C.1 / AC-C.3). Presence is watched by a MutationObserver **plus a 25 ms sampler**, not by polling: the old defect wiped the card and the next pass put it back, so a coarse check would most likely see it before and after and call that a pass. |
| the sync that was skipped is retried within seconds, not at the next minute | **AC-C.4.** After the held response is released, a **second `GET /cards` must reach the backend within 15 s** — and it carries the card up first, so the phrase is in the learner's cloud at the end, and the line their other device saved is on their screen. |

**The positive control, and the trap that made it necessary.** A third card is dropped into the **cloud only** while the download is held, as though the learner's phone had just saved it; the tests assert it reaches the screen. Without it the spec was **green and empty**, and the reason is worth writing down for anyone seeding the fake cloud: the shared `CardSchema` checks `id` with `z.uuid()`, `listCards` validates every item of `GET /cards` against it, and `makeCard` minted `seed-0001` at the time. One non-uuid id makes the whole list a contract mismatch, the pass **skips hydration entirely**, and "the card did not disappear" becomes true because nothing was ever downloaded. Measured directly: with the DW-51 fix deliberately removed the card still never vanished, and a service-worker recorder showed `local:cards` was **never written at all**. Local seeding is unaffected (nothing validates what is already on disk) — this bites only specs that expect a **hydrate**. Cards seeded into the cloud here carry real uuids, and `makeCard` now mints one of its own, so the trap is closed for seeds taken from the helper rather than merely documented.

**Why this is e2e and not a unit test.** The two halves live in two files and only one is reachable from a unit test. The card surviving is `lib/sync/sync-engine.ts` (covered by `sync-engine.hydration-race.test.ts`). The skip being *harmless* is produced entirely by `entrypoints/background.ts` — the outbox watch wakes `runSync`, the in-flight guard records that a sync was requested during the pass, and the trailing check at the end of the pass runs a second pass at once instead of waiting for the one-minute `cards-sync` alarm. That entrypoint is unreachable by unit tests (it says so itself, repeatedly), so this spec is the only automated thing standing over it — and it has to be, because another track in the same batch edits that very file.

**The bound, and why it is 15 s.** Once a pass ends, only two things can start the next one: the trailing chase (at once) or the alarm, and `browser.alarms` cannot go below **one minute**. So any deadline strictly between them is a correct test, and the gap is unusually roomy. 15 s sits a quarter of the way to the alarm — remove the chase and the earliest possible follow-up is still ~45 s past the deadline, so the test can never pass by catching the alarm — while being **twenty times** the chase's measured cost (**77 ms to 739 ms** for the whole second pass across runs on the batch machine; the spec prints the figure on every run, so drift stays visible rather than guessed at). A tenfold spread on an idle machine is itself the argument against tightening: every value under a minute catches the same regression, so a tighter bound buys no coverage and buys flakes.

**Proved able to fail — twice, against each half of the fix separately.**
- **Remove the DW-51 outbox re-read** (`sync-engine.ts`, back to pre-fix behaviour), rebuild, run: **test 1 fails**, reporting that the saved phrase left the screen and came back — two extra transitions in the presence log, i.e. the flicker itself. Test 2 still passes, correctly: the chase is untouched.
- **Remove the trailing chase** (`background.ts`, keep the flag reset, drop the `runSync()` behind it), rebuild, run: **test 2 fails** at the 15 s poll with its own message. Test 1 fails too, on its positive control — and that is not sloppiness but the shape of the feature: the pass under test deliberately does *not* hydrate, so the only hydration ever observable here is the chase's, and without a chase the other device's card is stranded as well. Test 1's failure message says so and points at test 2.

Both files restored, both tests green.

**New fake-backend mode.** `cardsGet: { mode: 'hold' }` parks the `GET /cards` response (the request is counted and time-stamped on arrival; the extension's fetch stays open) until `POST /__test/release-cards`. Default `'ok'`, so nothing any existing spec does changes. `/__test/state` gains `cardsGetHeld` — so a spec can *wait* for the pass to reach its download instead of guessing with a sleep — and `received.cardsGetAt` / `received.cardsGetReleasedAt`, both on the same server clock, so the gap between letting go and the next arrival is a real measurement. Helper: `releaseHeldCards(request)` → `{ released, at }`. A reset flushes anything parked first, so a wedged socket can never leak into the next test.

**Not automatable here (DEV_RULES §10).** Two things this spec does not claim:
- **That the alarm itself fires.** The spec proves the follow-up sync did *not* need the alarm; it never waits one out. `chrome.alarms`' own scheduling stays where it was — the SyncEngine unit tests, plus the "Background SyncEngine timing" entry at the bottom of this file.
- **The millisecond remainder of DW-51.** A save landing *after* the outbox re-read but before the hydration write has finished persisting is still lost, and `chrome.storage` has no compare-and-swap that could close it (T-29 / T-14, and DW-21 / T-33 for the identical sibling window on the card cache). The window went from a whole network round trip to a few milliseconds; this spec proves the round trip is gone, not that the milliseconds are. Named in `sync-engine.ts`'s own comment, and it stays a declared trade-off rather than a missing test.

### EXP-02 — the welcome page on install — `welcome.spec.ts`

The tab the worker opens once, on install and never on update. **Its OPENING is not
covered and cannot be**: Playwright can neither install an extension nor dispatch
`runtime.onInstalled` (DW-90 — the same wall the activation work hit), so "a fresh
install opens this tab" stays a manual check. Everything the tab is FOR is here.

| Test | Verifies |
|---|---|
| welcome › greets a new user with the two things they need | The page renders in its own extension tab, with the language question and all four "How it works" steps — if one silently stops rendering the page still "works" and teaches less. |
| welcome › the headline feature is on the page, with what the microphone is for | EXP-01's own block: the three shadowing steps, plus the sentence explaining the microphone prompt BEFORE the browser shows it saying "www.youtube.com" — unexplained, that prompt reads as a bug. |
| welcome › opening the page is counted, and says whether this is a first arrival | `welcome_opened`, with `language_already_set` read AFTER the hydrate so a re-install is not reported as a new user. Also guards the silent failure mode: an event name outside the closed union is DROPPED without a word, so an experiment can report nothing while looking fine. |
| welcome › the language a user picks is counted, and a change of mind is told apart | Two picks in a row produce `welcome_language_chosen` twice — `es/changed:false` then `fr/changed:true` — so "people choose a language here" is not inflated by people choosing three. |
| welcome › leaving for YouTube is counted, and whether they answered the question first | `welcome_cta_clicked` with `language_set`: someone who leaves without a language meets the in-player window instead, and that is a different journey. |
| welcome › the events actually LEAVE — a person who only visits this page is still counted | Asserts what reached the BACKEND, not what sits in the queue. The drain normally rides on a wake the product makes anyway (a save, a sync); this page's whole point is that the person may do nothing else, so its events make their own wake. Seen in prod first: install → open → pick a language → nothing in PostHog. |
| welcome › nothing is chosen for the user in advance | No language is preselected; the page asks rather than assumes. |
| welcome › choosing a language saves it as the setting the rest of the app reads | Both halves: the confirmation the user sees, AND `local:settings.native_language` on disk — the key every other surface reads. Written through the settings store, so a signed-in user's choice reaches the cloud profile rather than only local storage. |
| welcome › the choice is still there when the page is opened again | Survives a reload, with the button still marked pressed. |
| welcome › changing your mind replaces the choice rather than adding to it | The previous button is un-pressed — one language, not a growing set. |

### The harness's own contract — the fake mirrors the real backend — `fake-backend-contract.spec.ts` (DD-11, DW-127, DW-114)

Unlike every other spec in this file, this one tests the **harness** and not the product,
and it earns that place because a fake that is looser than the real backend **cannot
fail**. It makes the whole suite report "the client is fine" over a client that is not:
the extension's translate call loses its JSON header months from now, the real backend
answers 400 to every translation, the fake shrugs and answers anyway, it ships, and the
only symptom a user ever sees is "Translation unavailable" — for every phrase, for ever —
which is then investigated as a flaky test.

**No browser is launched.** The fake backend is reachable directly, so the whole file runs
in well under a second. Header assertions are built on raw `node:http` rather than the
`request` fixture, because Playwright's API context helpfully supplies
`content-type: application/json` when it sees a body — so "the client sent no content
type", the exact shape of the regression, is a request it cannot make.

| Test | Verifies |
|---|---|
| a translation sent as JSON comes back translated | The happy path, asserted first and deliberately: a strictness change that broke it would surface in some product spec and be blamed on the product. `counts.translate` goes up by one and `translateBadMediaType` does not move. |
| a translation whose JSON content type carries a charset is still translated | `application/json; charset=utf-8` — what `fetch` appends on its own — is accepted. Everything from the first `;` is a parameter list and is ignored, not matched, exactly as the real route ignores it. |
| a translation that shouts its content type in capitals is still translated | `APPLICATION/JSON` is the same declaration: RFC 9110 makes type and subtype case-insensitive, so refusing it would be a bug rather than a defence. |
| a translation sent as plain text is refused with 400 validation_failed | The status **and the error code** are asserted; the message prose is not, because the human-readable wording has one home in the real route and a second copy here would be the duplication DD-11 forbids. Only that the fake says *something*. |
| a translation sent as a form post is refused with 400 validation_failed | `application/x-www-form-urlencoded` — the other media type a CORS **simple request** may carry, i.e. the other shape that reaches the backend with no preflight and no permission asked. |
| a client that sends NO content type at all is refused, not waved through | The case a careless reading gets backwards ("no header, nothing to object to"), and the one the whole file exists for: a client that stops setting the header sends **no** header, it does not send a wrong one. |
| a content type that only looks like JSON is refused | `application/json5` — what a `startsWith` or substring implementation would wave through. The real route compares by **equality**, so the fake is identical here, not stricter. |
| a request that declares its content type twice cannot sneak the second one past the gate | Two `content-type` lines, written straight onto a socket because neither `fetch` nor `http.request` can express them. The real backend reads them as **one** value joined with a comma and refuses; a default Node server keeps the **first** and discards the rest, which would have read a clean `application/json` and called the vendor — the fake being looser, the one direction it may never be. |
| a refused translation is never counted as a call to the vendor | `counts.translate` does not move, **and neither does any other counter** — a refusal that quietly advanced something else would make every number a spec reads meaningless. |
| the harness can see how many requests were refused for their media type | `counts.translateBadMediaType` is the separate, readable record: two refusals, two. |
| a preflight before a translation is answered 204 with the methods, headers and max-age the real middleware sets | `GET`/`HEAD`/`POST`/`PATCH`/`DELETE`, `content-type`/`authorization`, `86400`, plus the reflected origin. The two lists are parsed and compared **as sets**: what a browser enforces is membership, so pinning `a,b` versus `a, b` would claim a guarantee nobody makes and go red one day while nothing was broken. |
| a preflight for a path the fake does not serve is answered too, not 404 | `/cards`, `/auth/refresh` and a route that does not exist. The real middleware runs **before routing**, so a fake that hung its handler off one route would pass the test above and fail here — which is precisely the shape the real backend had when Firefox could not reach it at all. |
| an extension asking from Chrome or from Firefox is allowed by name | Both schemes are reflected. Firefox mints a fresh uuid per **installation**, so there is no fixed string to allowlist and reflection is the only rule that can be written. |
| a web page gets no permission to call the backend from a browser | The security-shaped half, and the easy one to implement too permissively — a reflect-whatever-you-are-sent handler passes every other test here. `https://evil.example`, `https://www.youtube.com` (the one web origin our own code runs on, so the plausible place to carve an exception — it gets none, in the real backend too), plus `moz-extension.example.com` and `chrome-extension.evil.test`, which a substring check would admit. No origin at all is likewise granted nothing. **Absence** is asserted, which is the one thing a set comparison cannot smuggle past you. |
| the answer to a real translation carries the same origin verdict as the preflight | The reflection is global, not preflight-only. The denied request is still **served** — CORS is a gate in the browser, not a firewall — but the browser is told nothing that would let a page read the answer. |
| the backend never invites a browser to send cookies | `Access-Control-Allow-Credentials` is absent from both the preflight and the answer. A deliberate omission in the real middleware: this backend authenticates with a bearer token it sets itself, and a fake that quietly set the header would teach the suite a contract the product does not have. |
| a preflight is not mistaken for a translation | The whole counter set is unchanged by an `OPTIONS`, so a preflight can never be mistaken for a call to the vendor. |
| an ordinary route still refuses a body over the global cap | **DW-147.** `POST /cards` never opted out, so the global cap is the whole story for it — and it is the control for the next row: without it, "bulk accepts 70 KB" could just mean the fake caps nothing at all, which is precisely the state DD-41 found it in. |
| a first sign-in payload of a hundred real cards is accepted — the bulk route opts out of that cap | ~70 KB, several times the global cap, and the exact request DW-147 was about. If this ever answers 400 the client can no longer complete a first sign-in and the product loses cards, so it is the happy path the whole item exists to restore. One request, `cardsBulk` 1, `cardsBulkRefused` 0, all hundred stored. |
| a bulk body over the route's own cap is refused with 400 validation_failed, and nothing is stored | **B6** — the cap is raised deliberately, never removed. Counted as `cardsBulkRefused` and **not** as `cardsBulk`, the same separation `translate`/`translateBadMediaType` keep, so "the merge cost one request" can never be satisfied by a request thrown away unread. |
| a bulk body over the CLIENT's own chunk budget is refused too — the one place this fake is deliberately stricter | Between `bulkChunkBudgetBytes` and `maxBulkBodyBytes`: the real service would accept this, so the refusal cannot mask a server bug — it can only ever catch a CLIENT one, a packer that stopped honouring the budget it promised. That is the regression that would otherwise walk back in the first time somebody edits `chunkCardsByBytes`. |
| a bulk of more cards than one request may carry is refused, however little it weighs | The COUNT cap the real route gets from `BulkCardsRequestSchema`'s `maxLength(MAX_BULK_CARDS)`. Sent as deliberately SMALL cards, comfortably inside both byte caps, so the only thing that can refuse it is the count — which is DD-41's architectural point restated as a test: `CardSchema` limits no string's length, so no number of bytes bounds a number of cards, or the other way round. |
| the harness's own control plane is not capped — seeding sixty cloud cards is not a client request | `/__test/*` is the harness talking to itself, not the product's API. It has to be pinned: a well-meaning "apply the cap everywhere" tidy-up would break `merge.spec.ts`'s sixty-card cloud seed, and would break it with a `400` that reads as the product refusing something. |

**Proved able to fail.** Removing the fake's strict reading of a repeated `Content-Type`
turns the twice-declared case red; the same check was made against the real backend stood
up under `@hono/node-server`, whose raw bytes the header expectations were captured from.
The body-cap rows were checked the same way — see the probe note at the end of this file.

## Fake backend control API (`fake-backend/server.mjs`)

| Endpoint | Purpose |
|---|---|
| `GET /__test/health` | Readiness probe (Playwright waits on it). |
| `POST /__test/reset` | Restore default responses (auto-called before every test). |
| `POST /__test/config` | Shallow-merge config, e.g. `{ translate: { mode: 'unavailable' } }`, `{ cards: [...] }`, `{ billing: { mode: 'not_found' } }`. |
| `GET /__test/state` | Read `{ counts, received, cardIds, cards, cardsGetHeld }` for assertions (e.g. exactly one refresh, or the resulting cloud card ids after a bulk). `counts.translateBadMediaType` counts translations refused for their content type, **separately** from `counts.translate` — so "the vendor was called once" can never be satisfied by a request that was refused before the vendor was reached. `counts.cardsBulk` / `counts.cardsBulkRefused` keep the same separation for the upload: the first is "how many requests did this sign-in cost" (DD-41 promises ONE for a realistic hundred cards), the second is "did the client build a request the endpoint will not take" — which IS the DW-147 defect, so one counter conflating them would let the defect satisfy the promise. |
| `GET /__test/limits` | The caps this server enforces, as numbers: `{ globalMaxBodyBytes, maxBulkBodyBytes, bulkChunkBudgetBytes, maxBulkCards }`. It exists because a spec **cannot import them** — `@say-again/shared` is ESM-only (its exports declare `import` and no `require`) and Playwright loads `*.spec.ts` through CommonJS, so the import throws before a single test runs. Serving them is better than the copy that would otherwise be forced: a spec reading this asserts against the number the fake **actually enforces**, one import away from `shared`'s single definition site. |
| `OPTIONS` (any path) | 204 with the real CORS middleware's `Access-Control-Allow-Methods` / `-Allow-Headers` / `-Max-Age` / `Vary`, and the origin reflected only for a `moz-extension:` or `chrome-extension:` origin — never `Access-Control-Allow-Credentials`. **One global preamble, answered before routing**, mirroring the real middleware; the same reflection is on every non-`OPTIONS` response. **Not scriptable**, deliberately. |
| `POST /translate` | **First, unconditionally: a body whose media type is not `application/json` is refused `400 { error: { code: 'validation_failed' } }`** — before the counter and before the body is read, mirroring the real route (parameters and casing tolerated the same way, an **absent** header refused). Then `ok` → `{ translation: "[<lang>] <text>" }`; `unavailable` → 503 (→ "Server problem"); `network` → aborts the socket (→ `network_error` → "Offline"); `delay` → wait then ok; `malformed` → **200 with no `translation` field** — the backend keeping its promise to answer and breaking the contract in the body, which is the condition behind `error_occurred` / `backend_contract_mismatch` (DD-32). |
| `POST /a/e` | Anonymous analytics ingest (DD-32). **Public — no bearer**, deliberately: the body carries no account data and a token would attach an identity to the one thing built not to have one, so it sits above the auth gate exactly as the real route does. `analytics.mode`: `ok` → 204 and the batch is "forwarded" into `received.analyticsForwarded` with `environment` stamped from `analytics.environment` (the real service's rule, mirrored here the way `/cards/bulk` mirrors the real limit backstop) \| `unconfigured` → 204 and **nothing forwarded**, the state a build with no key is in and one the client must not be able to detect \| `unavailable` → 503 \| `network` → socket destroyed. Bodies land in `received.analytics` **verbatim**, counted in `counts.analyticsIngest`. |
| `POST /a/uninstall` | The goodbye page's answer (DD-32). Public, 204, body recorded verbatim in `received.uninstall` and counted in `counts.uninstall`. |
| `GET /goodbye.html`\|`.css`\|`.js` | The uninstall page, served from the **real backend module's own bytes** — HTML, CSS, script and the CSP value are extracted as text from `packages/backend/src/http/routes/goodbye.ts` rather than re-written, so the assertions are about the real page (see the analytics section for why, and for what that still does not prove). The extraction is **verified** — HTML ends in `</html>`, CSS in `}`, and the script must parse — so a backtick inside one of those templates, which truncates the slice, answers **500 naming the cause** instead of quietly serving a cut asset. Every `GET /goodbye.html` request line is recorded in `received.goodbyeRequests`, which is how the "the id is in the fragment, so the server never sees it" claim is asserted. |
| `POST /auth/refresh` | Public. `refreshMode`: `ok` → rotated session; `unauthenticated` → 401 (drives involuntary sign-out); `unavailable` → 503. |
| `POST /auth/signin`\|`signup`\|`confirm-email`\|`password-reset`\|`password-update`\|`oauth/google`\|`signout` | Auth-page flows; scriptable failure modes (`signin.mode='invalid'`, `signup.mode='exists'`, `confirmEmail.mode='invalid'`). |
| `GET`\|`PATCH /profile`, `POST /profile/merge` | Profile down/up-sync + first-sign-in settings merge; `PATCH` recorded in `received.profilePatch`. |
| `GET`\|`POST /cards`, `POST /cards/bulk`, `DELETE /cards/:id` | Cloud cards; `cardsPost.mode` (`limit`/`unavailable`); `/cards/bulk` mirrors the real keep-newest-within-`card_limit` backstop; sent cards recorded in `received.cards`/`received.bulk`. **`/cards/bulk` is capped three ways before any of that** (DD-41), each answering `400 validation_failed`: `maxBulkBodyBytes` (its own bound, the reason it is the exact-path opt-out from the global cap), `bulkChunkBudgetBytes` (**stricter than the real service on purpose** — the client promised never to build one, so this can only ever catch a client regression) and `maxBulkCards` (a cap in a different unit that neither byte cap implies). None of the three is scriptable, for the reason at the top of `server.mjs`. What IS scriptable is failure: `cardsBulk.mode` — `ok` \| `unavailable` (503) \| `network` (socket destroyed) \| `validation` (400, DW-147's own field shape) — so a spec can make the upload fail and then look at what is still on the device. `cardsGet.mode`: `ok` (default) \| `hold` — the GET is counted and time-stamped **on arrival** and then PARKED, leaving the extension's fetch open, which is the only way to put a real user action inside a sync pass's network round trip (DW-51). Arrival times land in `received.cardsGetAt`. |
| `POST /__test/release-cards` | Let go of every parked `GET /cards` and put the route back to `ok` (pass `{ keepHolding: true }` to park the next one too). Answers `{ released, at }`, where `at` is the server's clock at the instant it let go — the reference point for "how long until the next fetch arrived", recorded alongside in `received.cardsGetReleasedAt`. `/__test/reset` flushes anything parked before the state it belongs to disappears, so a wedged socket cannot leak into the next test. |
| `POST /cards/:id/review` | Rating sync (12.3). Applies the real repository's CONDITIONAL update — a stored rating that is already newer wins and the call still answers 200 (zero rows affected is a success). `cardsReview.mode`: `ok` \| `unavailable` (503) \| `network` (socket destroyed) \| `not-found` (404). Counted in `counts.cardsReview`, bodies in `received.reviews`. |
| `GET /review-player.html` | The review relay page (12.4), served to the browser as `https://relay.sayagain.test/review-player.html` via the `fixtures.ts` route. `reviewPlayer.mode: 'missing'` → 404, which is how "an unreachable relay" is staged. |
| `GET /review-player.js` | The stub player itself: same `sayagain-review-player` channel and message shapes as the production relay, driving a `<div>` instead of a YouTube iframe. `reviewPlayer.mode` / `silentVideoId` are baked in **at load time**, so a mid-session config flip cannot reach an already-framed relay. |
| `POST /billing/portal` | Customer Portal session; `billing.mode`: `ok` → `{ url }`; `not_found` → 404; `unavailable` → 503. |

## Firefox — `firefox/run.mjs` (DD-33, batch `batch/firefox-support` item C)

**One command, four checks, ~4 s headless:**
`pnpm --filter @say-again/extension e2e:firefox` (build it first with
`build:firefox`; first run also needs `playwright install firefox`). It loads the
**production** Firefox add-on `.output/firefox-mv3` into a real Firefox 151 over
Firefox's remote debugging protocol and drives it against the same local YouTube
snapshots as the Chromium suite. Measured 2026-08-05 on Windows 11 /
Playwright 1.61.1: **4 passed, 3.6–4.1 s.**

**Nothing runs it for you.** It is a local command, on demand, and it has only
ever been run on Windows. CI builds the Firefox add-on and runs AMO's validator
over it and deliberately does **not** run this (`firefox-addon` job, which says
why). So read the rows below as covered *when somebody runs them* — before a
Firefox release, and after any change to mounting, the background or the build
target.

| # | The scenario, as a user would state it | Story | What a green proves |
|---|---|---|---|
| 1 | opens a YouTube watch page → SayAgain mounts on it | **1.1** (mounting & isolation) | the whole chain on Gecko: the add-on installed, Firefox matched `*://*.youtube.com/*`, the content script ran, the Vue app mounted (`<say-again-ui>` attached) |
| 2 | the mounted UI carries the real compiled bundle | **1.1** | ~27 KB of compiled app CSS inside the shadow root — the built product, not an empty host element. The CSS-copy mechanism (`use-control-bar-host.ts`) reads exactly these `<style>` nodes, so an engine that stopped emitting them would surface here |
| 3 | the page has no player → the user sees SayAgain say so | **1.1** | Vue **rendered**: "Subtitles not detected." — deliberately the same assertion `smoke.spec.ts` makes on Chromium, so red-here-green-there is a genuine engine difference and not a flaky snapshot |
| 4 | the mounted UI reaches the background event page | **1.1**, and `DW-86`'s subject | the half of the add-on the page cannot show: settings hydration and the auth session both answer, so the background loaded and registered its listeners. Added by the item-C review after measuring the gap — with `background.js` replaced by a bare `throw`, checks 1–3 all passed. Its evidence is an **absence** (`[SayAgain] failed to …` never logged), so it is only as durable as that log wording — `firefox/README.md` says so at length |

Exit codes: `0` pass, `1` a real failure, **`2` the run could not decide** (no
Firefox build, a **stale** one, an **incomplete** one — a manifest naming files
that are not on disk, the shape a Ctrl-C'd build leaves — Firefox not downloaded,
or the snapshot itself never rendered). The build guard checks **currency, not
existence** — an add-on built before your change reports the world as it was, and
a pass from a stale folder is a lie (`DW-89`). Every failure names what did not
happen and what to check; nothing in that runner prints a bare "timeout".

### NO FIREFOX TEST SEEDS STATE — and it is the engine, not an oversight

Every seeding helper in the table at the top of this file (`seedCards`,
`seedSettings`, `seedSignedIn`, `seedUiState`, `storageSet`, `seedAnalyticsQueue`,
`readActionState`, …) reaches `chrome.storage.local` **through the MV3 service
worker**. Measured on Firefox MV3 (Playwright 1.61.1 / Firefox 151, 2026-08-05):

- `context.serviceWorkers()` → **empty** — Firefox MV3 runs a background **event
  page**, not a service worker;
- `context.backgroundPages()` → **empty** as well;
- Playwright **cannot navigate to a top-level `moz-extension://` URL** at all —
  every `waitUntil` times out, while a `fetch()` of the same origin from an
  ordinary page answers 200.

So there is no context a Firefox test can reach in which to run
`browser.storage.local.set`. **Any behaviour that needs seeded state — cards, a
signed-in session, settings, the review deck, the free-card limit, the toolbar
flag — is therefore untestable in `firefox/` today**, and nothing there may
pretend otherwise. A state-seeding bridge is deferred with two candidate shapes
(a hand-written modern RDP client, or a test-only bridge compiled into the
`--mode e2e` build; the second is recommended, being browser-agnostic).

### Where the Firefox-shaped risk IS covered — declared, not assumed (§10)

| What could break on Firefox and not on Chrome | Where it is covered | Kind |
|---|---|---|
| The **manifest** AMO would reject: MV3 pin, `background.scripts` (not `service_worker`), the 45-character name ceiling, the gecko id, `strict_min_version` ≥ 128, the data-collection declaration, the **unbranched** `minimum_chrome_version` (inert on Gecko — `lint:firefox` reports nothing for it — so what is asserted is that it is present and identical in both manifests, not that AMO cares) and the four-entry `permissions` list including `scripting` | `src/build-targets.acceptance.test.ts` (unit, over the config **and** the built artifact) + `pnpm lint:firefox` — AMO's own validator, run on every push by the **`firefox-addon` CI job**, which builds the target first | automated |
| The add-on **installs, injects, mounts and reaches its background** on Gecko | `firefox/run.mjs`, above | automated, but **run by hand** — not in CI, and proven on Windows only |
| Engine-specific **runtime seams** — shadow-piercing selection for capture, the toolbar action surface, the Google sign-in redirect URL | unit tests in the extension's Vitest suite (item B of `batch/firefox-support`); the underlying engine behaviours were measured on a real Firefox 151 and the measurements are recorded in `docs/mvp/dd.md` **DD-33** | unit + measured |
| Every **product flow** already covered above (capture → card → translate → review → billing) | the Chromium suite — the logic is engine-independent; what is engine-specific is the seams in the row above | automated (Chromium only) |
| The same flows **actually working on Firefox end to end**, and anything needing seeded state | **Lev's manual check-list**, on a real Firefox with the real backend | **manual** |
| A Firefox user **revoking the host permission** from `about:addons` (impossible on Chrome, permanent on Gecko — `srs.md` CON-12) | nothing yet — deferred, and it needs a user action no harness can perform | **manual / deferred** |
| **AMO submission** itself — signing, review, the sources archive | not covered; AMO release automation is deferred with the batch | **manual** |
| The **live-YouTube** half (`live/`) on Firefox | not ported, and not cheap to port: its load-bearing trick is Blink-specific (`--enable-automation` / `--disable-blink-features=AutomationControlled`, without which YouTube serves empty caption bodies) and has no Gecko equivalent | **manual** |

## Not automatable here (by design)

These stay manual / canary / unit-tested — the harness can't meaningfully cover them:
- **The sniffer actually CAPTURING a transcript** — every spec above hands the
  transcript over by hand (`postMessage({ source: 'sayagain-sniffer', type:
  'timedtext-body', … })`), which starts the pipeline one step *downstream* of
  `timedtext-sniffer.content.ts`. It has to: the snapshot pages have no YouTube player,
  so no `/api/timedtext` request is ever issued and there is nothing to intercept. (The
  multi-audio spec above does drive the real main-world script, but only its
  track-SELECTION half.) The response-body half — the sole source of every transcript in
  the product — is covered **live** by `live/checks/capture.mjs`, the only test anywhere
  that runs the whole chain from YouTube's own caption request through to our strip
  drawing and a phrase being captured off it. Run it after touching the sniffer, the
  transcript store or the strip's draw gate; see `live/README.md`.
- **The strip STAYING drawn — over time and across seeks.** Every strip spec above posts
  exactly one transcript and never posts another, which is not an oversight but a property
  of the fixtures: a snapshot page has no YouTube player, so nothing there can issue a
  second `/api/timedtext` — and a second arrival, or an ad break starting mid-strip, is what
  the **1.2.1 blank-strip defect** turns on (our strip replaced by the DW-71 placeholder
  five to ten seconds in, and again after every seek, while native captions carry on:
  `prod-reports/1.2.1/image.png`). Covered **live** by `live/checks/strip-persists.mjs`,
  which watches an untouched playing video for 45 s of judgeable time and then seeks
  forward, back and by clicking the progress bar. It is the only test anywhere that tells
  the **real strip**, the **DW-71 placeholder** and **neither** apart — they share one
  shadow host, so a check asserting "our UI is mounted" passes on the broken build. Run it
  after touching the transcript store, `strip-visibility.ts` or the strip's draw gate; see
  `live/README.md` for the three-state table and the `LIVE_VIDEO_LONG_CAPTIONS` requirement.
- **Real external services** — Supabase email OTP (3.1), password-reset email
  (3.3), Google OAuth consent (3.2), real Stripe payment / cancel round-trips
  (4.2 pay, 4.3 cancel), Supabase RLS / cross-user isolation (3.4/3.5/3.7). Their
  value IS the live integration; the fake backend only proves the client reacts
  correctly to a given response.
- **Background SyncEngine timing** — the signed-in steady-state cloud card UPLOAD /
  HYDRATE (POST/GET `/cards`) fires on the worker's alarm schedule, not synchronously
  on save/mount, so it isn't observable in an e2e window. Covered by SyncEngine unit
  tests. (The anonymous local-only path IS covered above, and the SIGN-IN merge bulk —
  which fires synchronously on `session-established` — is covered by `merge.spec.ts`.)
  **Narrowed by `hydration-chase.spec.ts`:** the ALARM-driven pass is still out of reach,
  but the **outbox-driven** one is not — an enqueue wakes the worker at once — so the
  upload-then-hydrate ordering, the mid-flight outbox re-read and the trailing chase that
  follows a skipped hydration are all asserted end to end there. What remains manual/unit
  here is genuinely the clock: a pass that nothing but the one-minute alarm could start.
- **Pending-translation auto-retry backoff** (2.3) — driven by `chrome.alarms`
  over minutes; unit-tested (`retry-pending`).
- **A physical click on the toolbar icon** (DD-31, `DW-84`) — Playwright cannot click browser
  chrome, and `chrome.action.onClicked.dispatch` is an internal binding rather than the
  extension API, so a spec built on it would one day stop matching the real click without
  failing. `toolbar-toggle.spec.ts` drives the flag instead and owns everything downstream;
  the icon→handler hop is a manual step plus the built-manifest assertion. The same section
  lists the other three toolbar cases that stay manual (a full browser restart, a
  service-worker eviction, badge legibility).
- **A real uninstall opening the goodbye page** (DD-32, `DW-90`) — Playwright cannot uninstall an
  extension, cannot click browser chrome, and `chrome.runtime` exposes **no getter** for the
  uninstall URL, so `setUninstallURL` cannot even be read back from the service worker.
  The URL we register is `src/lib/analytics/uninstall-url.test.ts`; the page at that address is
  `analytics.spec.ts`, which builds the URL itself from the stored `local:installId`. The hop
  between them — "the user removes SayAgain" to "that page opens with that id" — is a manual gate,
  exactly like `DW-84`. The same section lists the four other analytics cases that stay
  unit-tested or backend-tested (AC-106's actual eviction, the queue cap, the vendor forward, and
  exactly-once delivery).
- **`runtime.onInstalled` firing at all** (DD-34, `DW-90`) — Playwright can neither install nor
  update nor reload an extension, so the one binding between "the user installs or updates
  SayAgain" and the injection that activates their open tabs is a **manual** ten-second step (the
  `chrome://extensions` Reload button reports `update`). The **consequence** of that injection IS
  automated — `install-activation.spec.ts` drives the real `chrome.scripting.executeScript` from
  the worker and asserts the single interface, the absence of orphaned page styles and the single
  sniffer — and the seam behind it is unit-tested. See that section for the other two cases it
  does not claim (a tab activated mid-ad, which is live territory, and a surviving-but-dead
  interface, which needs a real update to synthesise).
- **Stripe webhook** (4.1) — backend-only; covered by the backend integration test.
- **Upgrade → Payment Link tab** (4.2 happy path) — needs a build with
  `WXT_STRIPE_PAYMENT_LINK` set; only the "unavailable" path is covered here.
- **That YouTube still fires `yt-navigate-finish`** (11.1, DD-22, T-61) — the SPA
  navigation tests above dispatch the event themselves, which proves how the extension
  HANDLES it but can never prove YouTube still SENDS it (the fixtures have no YouTube
  router at all). This is canary territory (DD-11) and is deliberately deferred as
  DW-58: if the event vanishes the extension degrades to the URL watchdog rather than
  breaking, so the canary buys earlier warning, not correctness.

- **The review card's REAL playback** (12.4) — the specs drive a local stub relay, so
  they prove the extension's half of the bridge and every fallback, but not YouTube's
  own behaviour. Real embedding policy (a video whose owner disabled embedding, an
  age-gated video, an ad inside the embed), the browser's real autoplay-with-sound
  policy, and the 152/153 refusals themselves stay manual/canary — see
  `docs/temp/review-embedded-player-feasibility.md`.

- **The bulk-upload SIZE CONTRACT as an invariant, and the packer's own arithmetic**
  (DW-147 `B2` and `B7`, DD-41 — **not** `B6`, whose rejection IS asserted above) — the
  harness proves the caps are *enforced* and that
  the client's payload *fits* them, both of which it can see on the wire. What it cannot
  see is the relationship: that `BULK_CHUNK_BUDGET_BYTES < MAX_BULK_BODY_BYTES` and that
  no chunk the packer emits can ever serialise above the budget **for any card content**.
  That is a property of `chunkCardsByBytes` over inputs no fixture enumerates, and a
  browser run of one payload cannot establish it — a test that tried would be asserting a
  universal from a single example. It lives in the shared/extension **unit tests**, which
  own the ordering rule (`B7`, newest-first prefix survival) for the same reason: the
  server-side overflow policy is exercised there against the cases a real merge does not
  produce. The e2e side asserts the one thing the unit side cannot — that the client and
  the service, built separately, agree on the wire, and (in the long-caption case above)
  that the order the packer promises is the order that actually left the browser.
- **The upload-pending signal reaching a user who never opens YouTube again** (DD-41,
  `B4`) — the chosen signal is the cards-panel footer, so it exists only while a YouTube
  page with the sidebar is open. `bulk-upload-capacity.spec.ts` asserts it at that next
  visit, which is the whole of what the design promises. Somebody who signs in on the auth
  tab and closes the browser is told nothing until then, and no spec here can change that:
  it is a property of the option taken, recorded as Lev's open question in the batch
  journal (a Chrome notification would close it and costs a new permission on a published
  listing).
- **Every Firefox behaviour that needs seeded state** — a signed-in session, saved
  cards, settings, the review deck, the free-card limit, the toolbar flag. Not a gap
  someone forgot to fill: Firefox MV3 exposes no service worker and no background page to
  Playwright, and a top-level `moz-extension://` URL cannot be navigated to, so there is
  no context in which a Firefox test could write `browser.storage.local`. The **Firefox**
  section above states what IS covered there (the add-on installs, injects, mounts and
  renders), and the table beside it says where each uncovered piece is covered instead —
  unit tests, `lint:firefox` in CI, or Lev's manual check-list. A state-seeding bridge is
  deferred with its two candidate shapes.

## The DW-147 specs, proved able to fail (2026-08-14)

A spec that passes both before and after a fix proves nothing, and the DW-147 specs are
the ones where that mattered most: the whole reason this defect survived to production is
that an existing spec (`merge.spec.ts`) went green over it for months. So each new case was
run against a deliberately broken tree and watched to go red. Three probes, each reverted
immediately; recorded here because "we believe it would have failed" is not the same claim
as "we watched it fail".

| Probe — what was broken | What went red |
|---|---|
| **The fake given the pre-fix BACKEND's shape**: `/cards/bulk` removed from the exact-path opt-out, so the global 16 KB cap applies to it exactly as it did before DD-41. | Four red, five green. Both B1 cases — the hundred-card sign-in never reached the cloud (101 expected, fewer arrived) and the long-caption sign-in shipped nothing — which is the defect itself, reproduced. Plus the contract row asserting the route is exempt (`200` expected, `400` received), and the route's-own-cap row, whose refusal now happens in the global preamble instead, so `cardsBulkRefused` never moves. |
| **The fake given its own pre-fix state**: all three bulk caps and the global cap disabled — no body limit of any kind, which is what this file enforced until the fix. | Exactly the four refusal rows in `fake-backend-contract.spec.ts`, and nothing else. The two acceptance rows stayed green, which is correct: they are happy paths and a fake that caps nothing still serves them. |
| **The fix's fourth hydration guard removed** from `runSyncPass` (`sync-engine.ts`), rebuilt, so a failed upload is once again followed by a hydrate. | The B3 + B4 case alone, and on its FIRST assertion — the deck. Five local cards expected, one received: `c10dc10d-…7`, the card the cloud alone had. That is the data loss, seen from outside, in the shape the user reported it. The other eight stayed green, which is right: this probe breaks nothing about what the endpoint accepts. |

The last one is why the assertions in that spec are ordered **data first**. With the
`counts.cardsGet` check leading, the probe reported only "the list was fetched" — true, and
the wrong headline. Reordered, the failure says the cards are gone.
