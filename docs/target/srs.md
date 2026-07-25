# SRS — SayAgain YouTube Extension
**Updated:** 2026-07-24 | **Status:** Draft

---

## 1. Scope

This document defines the system requirements for SayAgain. For business objectives and product goals, see `docs/brs.md`. For user needs and user stories, see `docs/target/urs.md`.

**In scope**
- Phrase capture from YouTube subtitles with instant translation at the moment of selection
- Replay of captured phrases using YouTube's existing player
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
| CON-03 | Phrase capture requires YouTube subtitles or closed captions to be available and enabled. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. The YouTube IFrame Player API is considered compliant with this constraint. |
| CON-10 | The extension must not request browser permissions beyond those required for phrase capture, storage, and sync. |
| CON-11 | All data transmitted between the extension and cloud services must be encrypted in transit. |

---

## 3. Assumptions and Dependencies

**Assumptions**
- The user has a supported browser with the extension installed and enabled.
- YouTube is accessible and the target video has subtitles or closed captions enabled.
- For registered users: a cloud service and authentication provider are available.
- For translation and lookup: a third-party translation API is available.
- Videos remain available on YouTube for replay; deleted or private videos are an edge case, not the norm.

**Dependencies**
- YouTube DOM and player API — subtitle element detection, timestamp seeking, playback control.
- YouTube SPA navigation — the extension must handle URL changes without a full page reload.
- Browser extension storage API — anonymous users use `chrome.storage.local`; registered users use IndexedDB for local card cache and SRS state. See `docs/temp/storage-strategy.md`.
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

### 4.2 Replay

The system shall seek and replay phrase moments using YouTube's existing player.

- The system shall seek the player to the phrase timestamp (±1 second) and resume playback.
- The system shall apply the user's context window when determining the replay segment start and end.
- When "pause after replay" is enabled, the system shall stop playback at the end of the replayed segment.
- When "pause after replay" is disabled, playback shall continue normally from the end of the segment.
- The system shall never re-download or buffer video content independently of YouTube's player.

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
- The library page is planned to migrate to a standalone website (e.g., app.sayagain.com) once a backend exists. The extension new tab implementation is the initial approach; the interface and feature set remain the same.

### 4.4 Spaced Repetition Review

The system shall schedule and present saved cards for spaced repetition review.

- The system shall schedule cards using the FSRS algorithm, adjusting intervals based on user ratings and tracked memory parameters (stability, difficulty, retrievability).
- The scheduling algorithm shall be isolated behind an interface, so alternative algorithms (e.g. SM-2) can be substituted without changes to the review UI or card storage model.
- **MVP note:** The MVP stage uses a simpler algorithm (SM-2 or equivalent); the architecture must allow migration to FSRS without data loss. See `docs/temp/srs-algorithm.md`. *(Implemented 2026-07-24 — the interface and the SM-2 rules are `mvp/dd.md` DD-25, the card fields DD-24, the feature `mvp/srs.md` §4.17.)*
- When a review card opens, the system shall automatically play the source video moment using an embedded YouTube IFrame player within the library page.
- The embedded player shall load the source video and seek to the phrase timestamp automatically on card open.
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

- Account creation and sign-in shall be optional; the extension must be fully functional without an account.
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
- Upon subscription cancellation, the system shall immediately archive cards above 100 and hide them from the user.
- The system shall display a resubscription prompt for 30 days after cancellation.
- If the user resubscribes within 30 days, the system shall restore all archived cards automatically, including their SRS state.
- If the user does not resubscribe within 30 days, the system shall permanently delete archived cards and revert the account to the free tier.

### 4.9 Live Transcript Panel

The system shall display a collapsible overlay panel with a live transcript of subtitle content as the video plays.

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

## 5. Non-functional Requirements

### Performance

**Phrase capture**
- The phrase card overlay must appear within 500 ms of text selection.

**Replay**
- Same-video replay: seek must complete and playback must begin within 1 second.
- Cross-video replay (iframe on library page): playback must begin within 3 seconds on a stable broadband connection. A loading state must be shown immediately while the player buffers.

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
- The extension must function correctly and identically on Chrome (MV3, desktop, minimum version 88) and Firefox (desktop, minimum version 109).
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
