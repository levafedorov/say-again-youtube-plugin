# SRS — SayAgain YouTube Extension
**Updated:** 2026-07-31 | **Status:** Draft

---

## 1. Scope

This document defines the system requirements for SayAgain. For business objectives and product goals, see `docs/brs.md`. For user needs and user stories, see `docs/target/urs.md`.

**In scope**
- Phrase capture from YouTube subtitles with instant translation at the moment of selection
- The extension's own rolling subtitle strip with a word-level karaoke highlight, and capture from it
- Replay of captured phrases using YouTube's existing player, including on-demand repeat with adjustable bounds
- An entry into the saved-card collection on YouTube pages with no video open
- Phrase library with search, filter, and spaced repetition review
- Export to CSV and Anki-compatible formats
- Optional account creation and cloud sync across devices
- Subscription-based tier management
- User-configurable settings (capture mode, native language, replay behavior, hover-to-pause)
- Live transcript panel with clickable words and search

**Out of scope**
- Bilibili and other video platforms (architecture is designed to accommodate future platform adapters; see `docs/temp/architecture-platform-abstraction.md`)
- Mobile application or standalone desktop app (backend API is designed without extension-specific coupling to enable future clients)
- AI-generated content (explanations, example sentences, quizzes)
- Video downloading or buffering outside of YouTube's player

---

## 2. Constraints

| ID | Constraint |
|---|---|
| CON-01 | The extension must work on YouTube.com in Chrome (Manifest V3) and Firefox on desktop. Safari on macOS is a lower-priority target; all features must work but Safari support may ship later than Chrome and Firefox. Mobile browsers are out of scope. |
| CON-03 | Phrase capture requires the video to **carry** a subtitle or closed-caption track. It does not require the viewer to have switched captions on: where a track exists but captions are off, the system turns them on itself (4.12, "Caption activation"). A video that carries no caption track at all cannot be captured from. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. The YouTube IFrame Player API is considered compliant with this constraint. |
| CON-10 | The extension must not request browser permissions beyond those required for phrase capture, storage, and sync. |
| CON-11 | All data transmitted between the extension and cloud services must be encrypted in transit. |

---

## 3. Assumptions and Dependencies

**Assumptions**
- The user has a supported browser with the extension installed and enabled.
- YouTube is accessible and the target video carries a subtitle or closed-caption track. It is **not** assumed that the viewer has switched captions on — the system does that itself (CON-03, 4.12).
- For registered users: a cloud service and authentication provider are available.
- For translation and lookup: a third-party translation API is available.
- Videos remain available on YouTube for replay; deleted or private videos are an edge case, not the norm.

**Dependencies**
- YouTube DOM and player API — subtitle element detection, timestamp seeking, playback control.
- YouTube SPA navigation — the extension must handle URL changes without a full page reload.
- Browser extension storage API — anonymous users use `chrome.storage.local`; registered users use IndexedDB for local card cache and SRS state. See `docs/temp/storage-strategy.md`. **MVP note:** the MVP stage uses `chrome.storage.local` for **every** tier, registered users included — the 100-card free cap sits well inside its quota and the simpler API was worth more than the headroom. IndexedDB, its schema and the migration on first sign-in are target-stage work, unbuilt (`mvp/dd.md` §4.5, `mvp/considerations.md` T-7).
- Cloud database and authentication service — for registered and subscribed users.
- Third-party translation API — for translation displayed on phrase cards.
- Payment gateway — for subscription purchase, cancellation, and renewal (required for tier management in 4.8).

---

## 4. System Features

### 4.1 Phrase Capture

The system shall detect text selection within YouTube subtitle elements and display a phrase card overlay.

- The system shall trigger a phrase card within 500 ms of text selection in an active subtitle.
- The phrase card shall expose three actions: Replay, Save, and Dismiss.
- The phrase card shall not obstruct YouTube video controls.
- The system shall dismiss the phrase card on a single click outside it or on Esc keypress.
- When hover-to-pause is enabled, the system shall pause video playback when the cursor enters the subtitle area.
- The system shall resume playback when the cursor leaves the subtitle area.
- The system shall capture surrounding subtitle sentences based on the user's context window setting (1–5 sentences before and after).
- The system shall accept a phrase selection made in the rolling subtitle strip (4.12) exactly as it accepts one made in the native caption line; the two produce the same phrase card and the same saved data.
- **First-capture invitation (UN-55).** On the user's first video the system shall show a one-time, visible invitation naming the capture gesture, and shall not show it again once the user has captured a phrase or dismissed it. It shall never obstruct video controls and shall never require a response.
- **Capture without a configured language (UN-56).** If no translation language is configured, the phrase card shall still open and the phrase shall still be saveable. The card shall offer the supported-language list inline; on choosing, the system shall fill in the translation for that card and for any card already saved awaiting one (4.6). A missing language setting shall never block capture.

### 4.2 Replay

The system shall seek and replay phrase moments using YouTube's existing player.

- The system shall seek the player to the phrase timestamp (±1 second) and resume playback.
- The system shall apply the user's context window when determining the replay segment start and end.
- When "pause after replay" is enabled, the system shall stop playback at the end of the replayed segment.
- When "pause after replay" is disabled, playback shall continue normally from the end of the segment.
- The system shall never re-download or buffer video content independently of YouTube's player.

**On-demand repeat (UN-58)**
- The system shall offer a repeat (loop) action alongside replay, on the phrase card and on the whole current subtitle line. Repeat plays the segment over and over, with a short gap between passes, until the user stops it; the control shall show plainly while it is on.
- The system shall let the user adjust the two ends of the repeated stretch — moving its start earlier and its end later in small steps — so a segment whose automatic boundaries clip the first or last word can be widened to hold the whole phrase. The adjusted bounds shall take effect on the next pass without restarting the session, and shall apply to the saved card's replay if the phrase is then saved.
- Repeat shall obey CON-05: it seeks and plays through YouTube's own player; nothing is downloaded or buffered independently.
- **MVP note:** the MVP stage ships the on-demand repeat over the captured fragment and the current line (`mvp/srs.md` §4.1, §4.13). Adjustable start/end bounds are target-stage work and are not implemented.

### 4.3 Phrase Library

The system shall persist and display saved phrase cards across two UI surfaces: the sidebar panel and the library page.

**Data**
- The system shall store each saved phrase together with its translation, the source video, the exact moment it was spoken, any captured context, the save date, and whether its translation is complete.
- The system shall display saved cards in reverse-chronological order in both surfaces.
- The system shall support permanent deletion of individual cards from both surfaces.
- For anonymous and free registered users, the system shall display the remaining card count toward the 100-card limit.
- The system shall block new saves and notify the user when the 100-card limit is reached.

**Sidebar panel** (accessible while watching YouTube)
- The sidebar shall display saved phrase cards from all videos.
- The sidebar shall include a "Current video only" toggle that filters the list to show only cards captured from the video currently being watched.
- The "Current video only" toggle shall update automatically when the user navigates to a different video.

**Library page** (opens in a new browser tab from the extension)
- The library page shall display the user's full phrase collection.
- The library page shall support searching cards by phrase text; results shall filter after 2 or more characters are entered.
- The library page shall support filtering cards by video; the user selects a video from a list of all videos they have saved phrases from.
- Search and video filter may be applied simultaneously.
- The library page is the primary surface for export, bulk management, and review session entry.

**Future**
- The library page is planned to migrate to a standalone website under our own domain, `say-again.app` (the backend already runs at `api.say-again.app` — `docs/DELIVERY.md` §2.1), once a backend exists. The extension new tab implementation is the initial approach; the interface and feature set remain the same.

### 4.4 Spaced Repetition Review

The system shall schedule and present saved cards for spaced repetition review.

- The system shall schedule cards using the FSRS algorithm, adjusting intervals based on user ratings and tracked memory parameters (stability, difficulty, retrievability).
- The scheduling algorithm shall be isolated behind an interface, so alternative algorithms (e.g. SM-2) can be substituted without changes to the review UI or card storage model.
- **MVP note:** The MVP stage uses a simpler algorithm (SM-2 or equivalent); the architecture must allow migration to FSRS without data loss. See `docs/temp/srs-algorithm.md`. *(Implemented 2026-07-24 — the interface and the SM-2 rules are `mvp/dd.md` DD-25, the card fields DD-24, the feature `mvp/srs.md` §4.17.)*
- When a review card opens, the system shall automatically play the source video moment using an embedded YouTube IFrame player within the library page.
- The embedded player shall load the source video and seek to the phrase timestamp automatically on card open.
- **Review plays in place (UN-64).** A session shall play every card's moment inside the review surface itself. Moving from one card to the next shall never navigate the surrounding page, reload it, or take the user to youtube.com — so a single session may mix cards drawn from any number of different videos. This shall hold on every surface a session can be started from: the library page and the panel on a YouTube page alike.
- **MVP note:** In the MVP stage, review sessions are launched from the **cards panel** on youtube.com, and the review card carries its **own embedded IFrame player** exactly as described above — framed through a backend-served relay page, because YouTube refuses to play its embed when the parent document is youtube.com itself (`mvp/dd.md` DD-27, `docs/temp/review-embedded-player-feasibility.md`). A session can therefore mix cards from different videos without navigating the host page. The **library page** that hosts the same card in the target stage is the part that is deferred, not the embedded player. *(Corrected 2026-07-24: the earlier note said the existing YouTube player is used directly; the MVP implementation embeds its own.)*
- Before the user reveals the answer, the review card shall display: the embedded video player, a Reveal button, and the current session progress (e.g. "Card 3 of 20"). No other card metadata shall be visible.
- Upon reveal, the card shall display the phrase text, translation, video title, and the four rating buttons.
- The system shall accept four ratings per card: Again, Hard, Good, and Easy.
- Again: the card is rescheduled for immediate re-review; stability resets.
- Hard: the interval grows slowly; difficulty increases.
- Good: the interval grows as scheduled; difficulty is unchanged.
- Easy: the interval grows faster than scheduled; difficulty decreases.
- Final user-facing labels for these four grades are a UX design decision, defined in the design spec.
- If the source video is unavailable, deleted, or the user is offline, the system shall fall back to displaying phrase text only, without playback.
- When offline, the review session shall remain fully functional in fallback mode; the review queue and FSRS scheduling shall be calculated from the local card cache.
- Ratings recorded during an offline review session shall be stored locally and synced to the cloud upon reconnection.

**Card lifecycle**
- A saved card enters the review queue immediately upon saving.
- When a card is permanently deleted, its SRS state is destroyed with it.
- When a card is archived, its SRS state is preserved and restored alongside the card if it is unarchived.
- If a restored card's scheduled review date has passed, the system shall treat it as due immediately.

**Session management**
- The session start screen shall display the number of cards due for review and allow the user to set how many cards to review in the current session, pre-filled with the daily review limit setting.
- The system shall limit the number of cards reviewed per day to the user's configured daily review limit.
- When the daily limit is reached, the session shall end even if more due cards remain.
- The session shall end when all cards scheduled for the current session have been reviewed.
- Upon session completion, the system shall display a summary showing the total cards reviewed and the distribution of ratings (Again / Hard / Good / Easy).

### 4.5 Export

The system shall allow users to export their phrase collection.

- The system shall export cards as a CSV file containing: phrase text, video title, video URL, timestamp, and save date.
- The system shall export cards in an Anki-compatible format.

### 4.6 Translation

The system shall automatically display a translation of the selected phrase when the phrase card opens.

- Translation shall appear on the phrase card at the moment of selection, before the user decides to save.
- Translation shall be rendered in the user's configured native language (see 4.10 Settings).
- Translation shall be fetched from a third-party API and cached to avoid redundant requests.
- The translation shall be stored alongside the phrase when saved, so it is available in the library and review sessions without a second API call.
- If the translation API is unavailable at save time, the card shall be saved immediately and marked as awaiting translation. The system shall automatically retry and fill in the translation when the API becomes available.
- Cards awaiting translation shall display a visual indicator in the library and review session until the translation is filled.

### 4.7 Account and Sync

The system shall support optional account creation and cloud sync.

- Account creation and sign-in shall be optional; the extension must be fully functional without an account (UN-50).
- The system shall offer at least two ways in: an email address with a password, and sign-in with a Google account, so the user need not create another password (UN-53). Both shall lead to the same account if the email matches.
- The system shall keep the user signed in across browser restarts, renewing the session without asking for the password again, until the user signs out (UN-51).
- The system shall let a user who has forgotten their password reset it themselves and regain access, without contacting support (UN-52).
- The system shall let the user sign out; after signing out, the cards cached on that machine remain readable.
- The system shall show, on a surface the user already visits, whether they are signed in and on which tier.
- The system shall sync phrase data and spaced-repetition scheduling state to the cloud for registered users.
- Upon first sign-in, the system shall automatically migrate all local storage cards to the cloud database.
- Upon subsequent sign-ins after an offline session, the system shall merge local cards and their SRS state into the cloud database.
- When merging, duplicate cards — the same phrase captured from the same video moment — shall be collapsed to one.
- When the same card has conflicting SRS state across devices (e.g. reviewed offline on two devices simultaneously), the system shall resolve the conflict using last-write-wins based on the rating timestamp.
- If the merged total exceeds the user's tier limit, the newest cards above the limit shall be archived.

### 4.8 Subscription and Tier Management

The system shall enforce tier-based card limits and manage subscription state.

- The system shall enforce a 100-card limit for anonymous and registered free users.
- The system shall grant unlimited card storage to subscribed users.
- The system shall let a subscribed user manage or cancel the subscription themselves, from inside the extension, by opening the payment provider's own hosted billing surface; no in-extension billing form is provided and no support contact is required (UN-54). A cancellation made there shall flow back to the system through the provider's webhook.
- Before the user confirms a cancellation, the system shall state plainly what happens to cards above the free limit and how long the resubscription window lasts (CON-09).
- Upon subscription cancellation, the system shall immediately archive cards above 100 and hide them from the user.
- The system shall display a resubscription prompt for 30 days after cancellation.
- If the user resubscribes within 30 days, the system shall restore all archived cards automatically, including their SRS state.
- If the user does not resubscribe within 30 days, the system shall permanently delete archived cards and revert the account to the free tier.

### 4.9 Live Transcript Panel

The system shall display a collapsible overlay panel with a live transcript of subtitle content as the video plays.

**Relationship to the rolling strip (4.12).** These are two different surfaces and both are wanted. The strip lives in the player's own caption area, is always on, and at rest shows the line being spoken with its neighbours — it is how the user reads and captures while watching, and scrolling it back already reaches the whole of what has been said in the video. The panel is a separate overlay: draggable anywhere over the video, collapsible, and presenting that same history as a body of text to work through rather than a live line to follow. **The difference is what can be done with the history, not how much of it there is** — only the panel searches across the video and lists the timestamped hits, only the panel makes every individual word clickable, and only the panel can be moved off the caption area and left open while watching. They overlap on scrolling back through earlier lines, and on nothing else. The panel is deferred in the MVP (`mvp/considerations.md` T-8) and the strip shipped; the strip does not make the panel redundant.

- The transcript shall include only subtitle content that has already been spoken; it updates live as new subtitles appear.
- The transcript shall not auto-scroll; the user controls the scroll position independently.
- The system shall render the transcript lazily to maintain performance on long videos.
- The overlay shall be positioned in the top-right corner by default and shall be draggable to any position on the video.
- The overlay shall be collapsible and expandable with a single action.
- Hovering over the transcript overlay shall not trigger hover-to-pause.
- Each word in the transcript shall be individually clickable.
- Clicking a word shall seek the video to that word's timestamp and open a phrase card, using the same flow as selecting text from subtitles directly.
- Transcript search shall activate when the user has typed at least 3 characters.
- Search results shall display a list of timestamps with surrounding phrase context, capped at 50 entries.
- When the result count exceeds 50, the system shall display a "showing first 50 results" indicator.
- Clicking a search result shall seek the video to that timestamp and open a phrase card; the result list shall remain visible.
- The user shall be able to dismiss search results and return to the full transcript view via an X button.

### 4.11 Review Statistics

The system shall display review statistics accessible from the library page.

- The system shall display the number of cards reviewed per day for the last 30 days.
- The system shall display the user's current review streak (consecutive days with at least one completed review session).
- The system shall display the user's overall retention rate (percentage of reviews rated Good or Easy out of all reviews).
- The system shall display the total review count for each individual card, visible in the card detail view.
- Statistics shall be calculated from locally stored review history and synced to the cloud for registered users.

---

### 4.10 Settings

The system shall expose a user-configurable settings panel accessible from both the YouTube sidebar and the library page.

- The settings panel shall be accessible from the YouTube sidebar while watching a video.
- The settings panel shall be accessible from the library page without returning to YouTube.
- **MVP note:** In the MVP stage, settings are accessible only from the YouTube sidebar. The library page settings surface is a target-stage feature.
- Settings changes shall take effect immediately without requiring a page reload.
- Settings shall be persisted in browser extension storage and survive page reloads and browser restarts.
- For registered users, settings shall sync to the cloud alongside phrase data.
- The system shall expose the following configurable options:

| Setting | Options | Default |
|---|---|---|
| Native language | Supported language list | None (prompt on first use) |
| Capture mode | Phrase only / With context | Phrase only |
| Context window | 1–5 sentences before and after | 1 sentence each side |
| Post-replay behavior | Pause after replay / Continue playing | Continue playing |
| Hover-to-pause | On / Off | On *(default flipped Off→On in the MVP redesign — a moving subtitle can't be selected otherwise; UX-DR-12)* |
| Daily review limit | 5–100 cards / Unlimited | 20 cards *(deferred in MVP — the session size is chosen per session from a constant default; `mvp/considerations.md` T-63)* |

- The native language setting controls the target language for all translations displayed in the extension.
- If no native language is configured, the system shall prompt the user on their first phrase selection to choose the translation language from the supported-language list (searchable, type to filter) before a translation is shown. There is no automatic detection or pre-filled suggestion. *(Corrected 2026-07-23: the earlier `navigator.language` pre-fill was rejected during MVP — the translation language is always chosen by the user, no browser/video language detection; see `docs/mvp/dd.md` §9 and `docs/temp/video-language-detection.md`.)*
- The context window setting shall only apply when capture mode is set to "With context".

---

### 4.12 Rolling Subtitle Strip & Karaoke

The system shall render its own **rolling subtitle strip** in the player's caption area in place of the native caption line, with a word-level highlight following the spoken audio, and shall allow capture directly from it (UN-59).

**The fallback floor — never worse than native.** This is the first requirement of the feature, not a caveat on it:

- The system shall hide the native caption line **only while its own strip has live caption data for the video being watched**.
- On any miss — the caption track was not observed, arrived in a format the system cannot read, or the video has no captions at all — the system shall keep or restore YouTube's native caption line, and shall never leave a blank or frozen strip in its place.
- Every other part of the extension shall continue to work on such a video: the phrase card still opens from the native caption line, saving, replay and review are unaffected.
- A video with no captions at all is a different case and is covered by the player notice in 4.13, not by this floor.
- The floor degrades in layers, each a complete product on its own: **word-level karaoke → line-level strip → native captions.** No layer may depend on the one above it being available.

**Caption activation (UN-65)**
- Where a video carries a caption track and the viewer has not switched captions on, the system shall **switch them on itself**. The learner shall not have to find the platform's caption control, or choose a track, to get the strip — opening the video is enough.
- The system shall select the track that carries the words actually being spoken: the **auto-generated track in the video's original language**, so that per-word timing is available; where the video offers several audio tracks, the one matching the audio actually playing. Where no auto-generated track exists, the system shall enable the video's first or default track instead, which yields the line-level layer of the floor above rather than nothing.
- The system shall never select a *translated* caption track for the strip. Translation is something the learner asks for on a captured phrase (4.6); the strip's job is to show what was said.
- **The viewer remains in charge, within a video.** Once activation has run, captions the viewer then switches off shall stay off: nothing shall turn them back on again for that video, and the strip disappears with them.
- **The viewer remains in charge, across videos.** The system shall read the viewer's own standing caption preference and leave it alone. Activation is a convenience for a viewer who has expressed no preference, **never an override of one who has** — somebody who has set captions off for their account shall not be switched back on every time they open a video. *(Target ambition. **MVP note:** the MVP activates unconditionally — `entrypoints/content/App.vue` fires the request on mount without reading any caption preference, and the sniffer's guard is per mount rather than per viewer — so a standing "captions off" choice is overridden on each new video. The within-a-video half above is what the MVP actually guarantees. Honouring the standing preference is target-stage work.)*
- The system shall not change caption state while an advertisement is showing: during an ad the player's caption state belongs to the ad, and setting a track there would leave the real video on the ad's language (4.15, ad quiescence).
- Activation shall be bounded rather than endless, and shall not be retried once the system has concluded it cannot succeed. Until that point the strip's place shall be held by a neutral waiting state; only once activation has actually run out shall the "no subtitles" notice be shown (4.13). The system shall never tell a viewer that a video has no subtitles while it is still trying to turn them on.

**Rolling strip**
- The line currently being spoken shall be shown sharp; the lines around it shall be present but dimmed, so the eye lands on the live line without the others disappearing.
- Strip text shall stay legible over any video content, including bright and white frames.
- The user shall be able to move back through earlier lines and read them at rest, and a single visible control shall return the strip to the live line.
- Clicking a line shall seek the video to the moment that line was spoken and resume following the live line from there. Clicking is distinct from selecting: a drag-selection captures, a plain click seeks.
- The strip shall not obstruct YouTube's own player controls or its menus.

**Karaoke highlight**
- Where the caption track carries per-word timing, the system shall highlight the word currently being spoken, advancing with the audio.
- Where per-word timing is unavailable, the system shall degrade to highlighting the whole current line rather than showing nothing.
- The system shall never show a highlight it cannot align to the audio: where the phrase cannot be matched one-to-one against timed words, plain text shall be shown instead. A misaligned highlight is worse than none.
- The same highlight shall run inside the phrase card while its fragment is being replayed or repeated, as a speak-along cue.

**Coverage ambition**
- The strip shall be available on **every** video that carries captions at all, whatever format its caption track arrives in. **MVP note:** the MVP stage draws the strip only from machine-readable (json3) tracks and falls through to native captions on the rest — a documented hole, `mvp/dd.md` DD-16 and `mvp/considerations.md` T-55. Closing it is target-stage work.

### 4.13 Player Notices

The system shall show notices over the player when the user's attention is needed, so a blocked or unusual state is never left to be inferred (UN-57).

- The system shall notify over the player, in the same visual language across surfaces, for at least: **no subtitles on this video** (capture is not possible here), **card limit reached**, **offline**, and **saved** (confirmation).
- A confirmation notice shall clear itself after a short moment; a blocking-state notice shall stay until the state ends and shall clear itself when it does.
- A notice shall never obstruct video controls and shall never require a response to continue watching.
- A "no subtitles" notice shall be shown only where the system positively knows there are none — never as a stand-in for "not loaded yet", and never while caption activation (4.12) is still being attempted. A neutral waiting state covers that interval; the notice is the answer, not the wait.
- Notices complement, and never replace, the quiet always-on status shown in the cards panel; the two shall use the same wording for the same state.

### 4.14 Dashboard — Cards Entry With No Video Open

The system shall provide an entry into the saved-card collection on the platform's pages where no video is open, so review does not require opening some video first (UN-60).

- The entry shall be present on the pages a user actually lands on without a video — the home feed, search results, channel pages, subscription feeds — and absent where a player-bound surface already serves (the watch page) or where the extension does not operate.
- It shall be visible at rest and discoverable at zero saved cards, and shall indicate the size of the collection without demanding the exact number be readable at a glance.
- Opening it shall present the **same** card collection surface as the watch page, minus only what has no meaning without a video (the current-video filter, the subtitle status).
- Playing a card from this surface shall take the user to that card's video at its exact moment.
- Settings shall be reachable from this surface without a video being open.
- Whether this surface is open shall be remembered per device and shall be **independent** of the watch-page panel's state, so neither opens itself as a side effect of the other.

### 4.15 Page Integration

The system's own surfaces shall behave as part of the page they sit in rather than as something bolted on.

**Theme parity (UN-61)**
- The system shall render its page-level surfaces in the light or dark theme the platform itself is currently using, and shall follow a change of that theme live, without a reload or remount.
- The system shall expose **no theme setting of its own** — a second control to keep in step is a second thing to get out of step.
- Surfaces that sit over the video are exempt and stay dark, matching the player's own menus, whatever the page theme is.

**Quiet arrival and navigation (UN-62)**
- The system shall paint its own surfaces only after the page's own interface for that page has appeared, so nothing of the extension flashes in early and then moves or vanishes.
- The system shall nonetheless always appear: if the page's readiness cannot be established, the system shall mount anyway within a bounded time rather than staying invisible.
- The system shall follow in-page navigation **promptly and exactly once per real navigation**, ignoring cosmetic URL rewriting, and shall not tear down and rebuild a surface that is still on the same page or the same video.
- The system shall not depend on a single platform-internal signal to know it has navigated: an independent fallback shall route the navigation within a few seconds if that signal does not arrive, so an internal change at the platform degrades the experience rather than killing it.

**Ad quiescence (UN-63)**
- While the player is showing an advertisement, the system shall suppress **every** path that interacts with the subtitle area: subtitle text shall not be selectable, a selection shall not open a phrase card, and hover-to-pause shall not hold the ad paused.
- Playing a saved card for the video currently open shall defer its seek until the ad ends, rather than fighting the ad or failing.
- A phrase card already open when the ad begins shall be left open; no work in progress is destroyed.
- Surfaces that merely display saved cards shall remain fully usable throughout an ad — only interaction with the player and its subtitles is suppressed.

---

## 5. Non-functional Requirements

### Performance

**Phrase capture**
- The phrase card overlay must appear within 500 ms of text selection.

**Replay**
- Same-video replay: seek must complete and playback must begin within 1 second.
- Cross-video replay (embedded iframe in a review card): playback must begin within 3 seconds on a stable broadband connection. A loading state must be shown immediately while the player buffers. The budget covers the whole chain, and in the MVP shape most of it is spent before YouTube is reached at all: the card frames a **relay page served from our own https origin** (DD-27), so the relay must be fetched and ready before the embed inside it can even start loading. On the target-stage library page — itself an ordinary https page — that hop disappears and the card embeds the player directly.

**Translation**
- Translation must appear on the phrase card within 500 ms for a cached result.
- Translation must appear within 2 seconds for a fresh API call. A loading indicator must be shown while the request is in flight.

**UI rendering**
- The library page must render the first 50 cards within 1 second of opening, regardless of total collection size.
- Review session card transitions must complete within 300 ms.
- The transcript panel must render incrementally; no single render pass may block the main thread for more than 50 ms.

**Memory**
- The content script memory footprint must not exceed 50 MB during a typical YouTube session.
- The content script must not have unbounded memory growth; transcript accumulation on long videos must not cause noticeable degradation (enforced by lazy rendering in 4.9).

**Network**
- All sync and translation API calls must be non-blocking; no background network request may delay or freeze the extension UI.
- The extension must not make network requests during YouTube's page load sequence.

### Reliability
- The save confirmation must not be shown to the user until the local storage write has completed successfully. Cloud sync is fire-and-forget and must not block the confirmation.
- If the translation API is unavailable, the extension must still allow phrase capture and save. The translation shall be filled in automatically when the API recovers (see 4.6).
- If cloud sync is unavailable, the extension must continue to function fully using local storage. Sync shall resume automatically when connectivity is restored; no local changes shall be lost.
- If the content script cannot detect subtitle elements, the sidebar panel must display a "Subtitles not detected" message. The library and review session remain fully functional.
- The extension must handle YouTube DOM changes and SPA navigation without crashing.
- Registered users must have access to a local cache of their cards for offline use.
- All existing phrase cards must remain accessible and display correctly after an extension update. Data schema changes between versions must be handled via migration without data loss.

### Security
- User credentials and auth tokens must not be stored in plaintext. Auth tokens must be stored in `chrome.storage.local` and must not be accessible to page JavaScript.
- All cloud data in transit must use HTTPS.
- The extension must request only the minimum browser permissions necessary.
- Translation API keys must not be embedded in the extension's client-side code. API calls to the translation service must be proxied through the extension's backend.
- All user-generated content (phrase text, video titles) must be rendered as plain text, never as HTML, to prevent XSS injection into the YouTube page.
- The extension must inform users that selected phrase text is sent to a third-party translation API for processing. This must be disclosed in the privacy policy.

### Compatibility
- The extension must function correctly and identically on Chrome (MV3, desktop) and Firefox (MV3, desktop). **The binding minimum versions are stage-level and have one home** — `mvp/srs.md` NFR18 — because they are *derived* from the manifest keys and APIs the bundle actually uses (DD-35, DD-33) rather than chosen as an ambition. This line carried `88` and `109` until 2026-08-07; both were placeholders that predated the features which constrain them, and `88` had been impossible since the MAIN-world sniffer shipped.
- Safari on macOS (minimum version 14) is a lower-priority target; all features must work identically but Safari support may ship after Chrome and Firefox.
- Mobile browsers are out of scope.

---

## 6. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC-01 | Selecting text in an active YouTube subtitle triggers a phrase card overlay within 500 ms. |
| AC-02 | Pressing Replay seeks the player to the phrase timestamp (±1 second) and resumes playback. |
| AC-03 | Pressing Save stores the phrase with its source video, the exact moment it was spoken, and the save date. |
| AC-04 | The saved phrase list displays all saved cards in reverse-chronological order. |
| AC-05 | Clicking a phrase card in the list navigates to the video at the correct timestamp and plays it. |
| AC-06 | Deleting a phrase card removes it permanently from storage. |
| AC-07 | The phrase card overlay does not block video controls and can be dismissed with a single click or Esc. |
| AC-08 | The settings panel exposes a capture mode toggle: "phrase only" vs "with context". |
| AC-09 | In context mode, the user can set a context window of 1–5 sentences before and after the selected phrase. The default is 1 sentence on each side. |
| AC-10 | The saved phrase card and the Replay action both reflect the configured context window. |
| AC-11 | The settings panel exposes a post-replay behavior toggle: "pause after replay" vs "continue playing". |
| AC-12 | When "pause after replay" is on, the player stops at the end of the replayed segment. When off, playback continues normally. |
| AC-13 | When hover-to-pause is enabled, hovering over the subtitle area pauses the video within 300 ms. |
| AC-14 | Moving the cursor away from the subtitle area resumes playback from the paused position. |
| AC-15 | When the 100-card limit is reached, the Save action is disabled and a limit indicator is shown to the user. |
| AC-16 | A review session presents cards in spaced repetition order and plays the source video moment automatically on card open. |
| AC-17 | The four ratings (Again / Hard / Good / Easy) produce distinct scheduling outcomes: Again resets the interval; Hard grows it slowly; Good grows it as scheduled; Easy grows it faster than scheduled. |
| AC-18 | If the source video is unavailable during a review session, the card displays phrase text without attempting playback. |
| AC-19 | Export produces a valid CSV file containing phrase text, video title, URL, timestamp, and save date for each card. |
| AC-20 | Signing in for the first time migrates all local storage cards to the user's cloud account. |
| AC-21 | Sign-in merge removes duplicate cards (the same phrase from the same video moment); no duplicate entries appear after merge. |
| AC-22 | Upon subscription cancellation, cards above 100 are immediately hidden and a resubscription banner is displayed. |
| AC-23 | Resubscribing within 30 days restores all archived cards automatically. |
| AC-24 | After 30 days without resubscription, archived cards are permanently deleted and the account returns to the free tier. |
| AC-25 | The transcript overlay appears in the top-right corner by default and can be dragged to any position on the video. |
| AC-26 | The transcript overlay can be collapsed and expanded with a single action without losing scroll position. |
| AC-27 | The transcript updates live as new subtitles appear and does not auto-scroll. |
| AC-28 | Clicking a word in the transcript seeks the video to that timestamp and opens a phrase card using the same flow as subtitle selection. |
| AC-29 | Transcript search activates only after 3 or more characters are entered. |
| AC-30 | Search results show a list of timestamps capped at 50 entries; a "showing first 50 results" indicator appears when the limit is reached. |
| AC-31 | Clicking a search result seeks the video to that timestamp and opens a phrase card; the result list remains visible. |
| AC-32 | An X button dismisses search results and returns the panel to the full transcript view. |
| AC-33 | Hovering over the transcript overlay does not trigger hover-to-pause. |
| AC-34 | The phrase library supports text search; cards filter to matches after 2 or more characters are entered. |
| AC-35 | The phrase library supports filtering by video source; selecting a video shows only cards captured from that video. |
| AC-36 | Search and video filter can be applied simultaneously. |
| AC-37 | The settings panel is accessible from the YouTube sidebar while watching a video, and from the library page without returning to YouTube. |
| AC-38 | Settings changes take effect immediately without a page reload. |
| AC-39 | Settings persist across page reloads and browser restarts. |
| AC-40 | The context window setting is inactive when capture mode is set to "Phrase only". |
| AC-48 | On first phrase selection with no native language configured, the extension prompts the user to choose the translation language from the searchable supported-language list before the phrase card completes; no automatic detection or pre-fill. *(Corrected 2026-07-23 — see §4.10.)* |
| AC-41 | The session start screen displays the number of cards due today and an editable field for the session card count, pre-filled with the daily review limit setting. |
| AC-42 | When the daily review limit is reached, the session ends automatically even if more due cards remain. |
| AC-43 | Upon session completion, a summary screen displays the total cards reviewed and the count of each rating given. |
| AC-44 | The statistics view displays cards reviewed per day for the last 30 days. |
| AC-45 | The statistics view displays the current review streak in consecutive days. |
| AC-46 | The statistics view displays the overall retention rate as a percentage of Good or Easy ratings out of all ratings. |
| AC-47 | The card detail view displays the total number of times that card has been reviewed. |

Every criterion below **except AC-97, AC-98 and AC-99** carries the same id as in `mvp/srs.md` — the AC namespace is shared across stages (`docs/README.md`), so each of those is one criterion stated at vision level here and at implementation level there. Those three have no MVP counterpart at all (`mvp/srs.md` stops at AC-96); they describe ambition beyond what the MVP built, and each of the three rows says so in its own text.

An id absent from `mvp/srs.md` is **not** by itself a mark of target-only ambition. Much of the first table above is vision work the MVP deferred whole — export, review statistics, the library page, the transcript panel, the cancellation grace period — and those ids are missing from `mvp/srs.md` for that reason instead. What distinguishes AC-97, AC-98 and AC-99 is that they sharpen features the MVP *did* ship.

| ID | Criterion |
|---|---|
| AC-50 | A user can create an account and sign in; after sign-in, the collection loads from the cloud account. |
| AC-52 | A signed-in user stays signed in across browser restarts without re-entering the password, and is signed out only by asking to be. |
| AC-54 | A subscribed user can open the payment provider's own hosted billing surface from inside the extension and cancel there; the cancellation reaches the account without any support contact, and what happens to cards above the free limit is stated before the user confirms. |
| AC-55 | A user who has forgotten their password can reset it themselves and sign in again with the new one. |
| AC-56 | A user can sign up and sign in with a Google account, arriving at the same collection as an email account with the same address. |
| AC-64 | On the user's first video a one-time invitation names the capture gesture; it does not reappear once a phrase has been captured or the invitation dismissed, and it leaves nothing behind at rest. |
| AC-65 | The phrase card offers repeat alongside replay: repeat plays the segment over and over with a gap between passes until the user stops it, and shows plainly while it is on. |
| AC-66 | With no translation language configured, selecting a phrase still opens the card and still allows a save; the card offers the language list inline rather than sending the user to settings. |
| AC-67 | A card saved before a language was chosen says so, and is filled with a translation once the language is chosen. |
| AC-68 | A no-subtitles, limit-reached, offline or saved state raises a notice over the player in the shared visual language; the saved notice clears itself shortly, a blocking-state notice clears when the state ends, and none of them obstruct the video controls or demand a response. |
| AC-73 | On a video whose captions the system can read, the rolling strip stands in for the native caption line: the spoken line sharp, its neighbours dimmed but present, the spoken word highlighted as it is heard, earlier lines reachable by scrolling back, and one visible control returning to the live line. Clicking a strip line seeks the video to that line's moment; a drag-selection over the same line opens a phrase card instead. |
| AC-74 | On a video whose captions the system cannot read — no track observed, an unreadable format, or no captions at all — YouTube's native caption line is left or restored exactly as it was, no blank or frozen strip is drawn in its place, and capture, saving, replay and review all still work. |
| AC-78 | Where per-word timing exists, the same word highlight runs inside the phrase card while its fragment is replayed or repeated; where the phrase cannot be matched one-to-one to timed words, plain text is shown and no highlight appears at all. |
| AC-79 | Switching the platform between light and dark re-colours the extension's page-level surfaces immediately, with no reload, no remount, and no theme setting of the extension's own. |
| AC-80 | Surfaces that sit over the video stay dark in both platform themes, matching the player's own menus. |
| AC-81 | On a page with no video open, an entry into the saved cards is visible — present even at zero saved cards — and indicates the size of the collection. |
| AC-83 | Opening that entry presents the same card collection surface as the watch page minus only what has no meaning without a video; playing a card from it opens that card's video at its exact moment; settings open from it without a player; and its open state persists per device and does not change the watch-page panel's state in either direction. |
| AC-84 | The extension's surfaces are attached only once the page's own interface for that page has appeared — never before it — and appear regardless within a bounded time if that cannot be established, so the extension never simply fails to show up. |
| AC-87 | While an ad plays, subtitle text is not selectable, a selection over it opens no phrase card, and hovering does not pause the ad; when the ad ends all three behave normally again, and a phrase card already open when the ad started is still open. |
| AC-88 | While an ad plays, playing a saved card for the currently-open video defers its seek until the ad ends and then plays the fragment; surfaces that merely display saved cards stay usable throughout. |
| AC-89 | A real in-page navigation is acted on exactly once and cosmetic URL rewriting is not acted on at all; if the platform's own navigation announcement stops arriving, an independent fallback still routes the navigation within a few seconds. |
| AC-95 | A review session plays each card's moment inside the review surface itself: consecutive cards from different videos play one after another with no page navigation and no reload, on every surface a session can be started from, and no other audio overlaps them. |
| AC-97 | Moving the start of the repeated stretch earlier, or its end later, changes what the next pass plays without restarting the repeat, and the adjusted bounds are what the card replays if the phrase is then saved. *(Target-only — the MVP repeats the automatic segment and offers no bound adjustment.)* |
| AC-98 | The rolling strip and its word highlight are available on every video that carries captions at all, whatever format the caption track arrives in. *(Target-only — the MVP draws the strip from machine-readable tracks alone and falls through to native captions on the rest; `mvp/dd.md` DD-16, `mvp/considerations.md` T-55.)* |
| AC-99 | A viewer who has set captions off for their account stays off: opening a new video does not switch them back on. Activation acts only where the viewer has expressed no such preference — and a mid-video switch-off is honoured for the rest of that video in either stage. *(Target-only — the MVP activates on every video without reading any caption preference.)* |
