# SRS — SayAgain YouTube Extension
**Updated:** 2026-06-06 | **Status:** Draft

---

## 1. Scope

This document defines the system requirements for SayAgain. For business objectives and product goals, see `docs/brs.md`. For user needs and user stories, see `docs/target/urs.md`.

---

## 2. Constraints

| ID | Constraint |
|---|---|
| CON-01 | The extension must work on YouTube.com in Chrome (Manifest V3), Firefox, and Safari. |
| CON-03 | Phrase capture requires YouTube subtitles or closed captions to be available and enabled. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. |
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
- Browser extension storage API (`chrome.storage.local` or equivalent) — for anonymous and cached data.
- Cloud database and authentication service — for registered and subscribed users.
- Third-party translation API — for translation and dictionary lookup feature.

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

The system shall persist and display saved phrase cards.

- The system shall store for each card: phrase text, video title, video URL, timestamp (seconds), save date, and context window content.
- The system shall display saved cards in reverse-chronological order.
- The system shall support permanent deletion of individual cards.
- For anonymous and free registered users, the system shall display the remaining card count toward the 100-card limit.
- The system shall block new saves and notify the user when the 100-card limit is reached.

### 4.4 Spaced Repetition Review

The system shall schedule and present saved cards for spaced repetition review.

- The system shall schedule cards using a spaced repetition algorithm, adjusting intervals based on user ratings.
- When a review card opens, the system shall automatically play the source video moment.
- The system shall hide phrase text and translation until the user explicitly reveals them.
- The system shall accept two ratings per card: "Remember" and "Don't remember".
- "Don't remember" shall shorten the next review interval; "Remember" shall lengthen it.
- If the source video is unavailable or deleted, the system shall fall back to displaying phrase text only, without playback.

### 4.5 Export

The system shall allow users to export their phrase collection.

- The system shall export cards as a CSV file containing: phrase text, video title, video URL, timestamp, and save date.
- The system shall export cards in an Anki-compatible format.

### 4.6 Translation and Lookup

The system shall provide in-extension translation and dictionary lookup.

- The system shall display a translation or dictionary entry for a saved phrase without navigating away from the extension.
- Translation shall be fetched from a third-party API and cached to avoid redundant requests.

### 4.7 Account and Sync

The system shall support optional account creation and cloud sync.

- Account creation and sign-in shall be optional; the extension must be fully functional without an account.
- The system shall sync phrase data to the cloud for registered users.
- Upon first sign-in, the system shall automatically migrate all local storage cards to the cloud database.
- Upon subsequent sign-ins after an offline session, the system shall merge local cards into the cloud database.
- Merge deduplication shall be performed by (video URL + timestamp); duplicate entries shall be collapsed to one.
- If the merged total exceeds the user's tier limit, the newest cards above the limit shall be archived.

### 4.8 Subscription and Tier Management

The system shall enforce tier-based card limits and manage subscription state.

- The system shall enforce a 100-card limit for anonymous and registered free users.
- The system shall grant unlimited card storage to subscribed users.
- Upon subscription cancellation, the system shall immediately archive cards above 100 and hide them from the user.
- The system shall display a resubscription prompt for 30 days after cancellation.
- If the user resubscribes within 30 days, the system shall restore all archived cards automatically.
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

---

## 5. Non-functional Requirements

### Performance
- The phrase card overlay must appear within 500 ms of text selection.
- Replay seek must complete and playback must begin within 1 second.
- The extension must not measurably increase YouTube page load time.

### Reliability
- Phrase data must not be lost due to extension errors or crashes.
- The extension must handle YouTube DOM changes and SPA navigation without crashing.
- Registered users must have access to a local cache of their cards for offline use.

### Security
- User credentials must not be stored in plaintext in the browser or extension storage.
- All cloud data in transit must use HTTPS.
- The extension must request only the minimum browser permissions necessary.

### Compatibility
- The extension must function correctly across Chrome (MV3), Firefox, and Safari.
- The extension must handle YouTube SPA navigation, detecting video changes without a full page reload.

---

## 6. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC-01 | Selecting text in an active YouTube subtitle triggers a phrase card overlay within 500 ms. |
| AC-02 | Pressing Replay seeks the player to the phrase timestamp (±1 second) and resumes playback. |
| AC-03 | Pressing Save stores: phrase text, video title, video URL, timestamp (seconds), and save date. |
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
| AC-17 | Rating "Don't remember" reschedules the card for an earlier review; rating "Remember" extends the interval. |
| AC-18 | If the source video is unavailable during a review session, the card displays phrase text without attempting playback. |
| AC-19 | Export produces a valid CSV file containing phrase text, video title, URL, timestamp, and save date for each card. |
| AC-20 | Signing in for the first time migrates all local storage cards to the user's cloud account. |
| AC-21 | Sign-in merge deduplicates cards by (video URL + timestamp); no duplicate entries appear after merge. |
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
