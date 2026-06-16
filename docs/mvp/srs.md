# SRS — SayAgain MVP
**Updated:** 2026-06-16 | **Status:** Approved

---

## 1. Scope

This document defines the system requirements for the **MVP stage** of SayAgain. It is a subset of `docs/target/srs.md`. For business objectives see `docs/brs.md`; for MVP user needs and stories see `docs/mvp/urs.md`.

Feature, constraint, and acceptance-criteria IDs are inherited from `docs/target/srs.md` for traceability. Gaps in the sequence are deferred features. MVP-specific acceptance criteria are numbered from AC-49.

**In scope**
- Phrase capture from YouTube subtitles with instant translation at the moment of selection
- Replay of captured phrases using YouTube's existing player
- Persistent phrase storage (local for anonymous users, cloud for registered users)
- Sidebar phrase list with "current video only" filter
- Hover-to-pause and native-language settings
- Optional account creation and cloud sync (Supabase)
- Subscription via Stripe to lift the 100-card limit

**Out of scope (deferred to later stages)**
- Full-screen library page, search, and video filter
- Context window / capture mode and post-replay behavior settings
- Spaced repetition review, session management, and statistics
- Export to CSV / Anki
- Live transcript panel
- Multi-device offline merge and SRS-state conflict resolution
- 30-day archival / grace period after cancellation
- Safari support; mobile browsers; other video platforms

---

## 2. Constraints

| ID | Constraint |
|---|---|
| CON-01 | The extension must work on YouTube.com in Chrome (Manifest V3) and Firefox on desktop. Safari and mobile browsers are out of scope for MVP. |
| CON-03 | Phrase capture requires YouTube subtitles or closed captions to be available and enabled. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. The YouTube IFrame Player API is considered compliant. |
| CON-10 | The extension must not request browser permissions beyond those required for phrase capture, storage, sync, translation, and authentication (the `identity` permission is required for the Google OAuth web-auth flow). |
| CON-11 | All data transmitted between the extension and cloud services must be encrypted in transit. |

---

## 3. Assumptions and Dependencies

**Assumptions**
- The user has a supported browser (Chrome or Firefox) with the extension installed and enabled.
- YouTube is accessible and the target video has subtitles or closed captions enabled.
- A Supabase project (auth + database) is provisioned.
- A translation API is available, accessed through a backend proxy.

**Dependencies**
- YouTube DOM and player API — subtitle detection, timestamp seeking, playback control.
- YouTube SPA navigation — handle URL changes without a full page reload.
- Browser extension storage API — `chrome.storage.local` for anonymous users and settings.
- Backend API service — a single backend the extension talks to for authentication, card sync, translation, and the Stripe webhook. It holds all server-side secrets (translation API key, store credentials).
- Supabase — backing store behind the backend service: authentication and cloud card storage for registered users. The extension does not call it directly.
- Stripe — subscription purchase via a hosted Payment Link, with a webhook updating subscription status through the backend service.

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

### 4.2 Replay

The system shall seek and replay phrase moments using YouTube's existing player.

- The system shall seek the player to the phrase timestamp (±1 second) and resume playback.
- The system shall never re-download or buffer video content independently of YouTube's player.

### 4.3 Phrase List (Sidebar)

The system shall persist and display saved phrase cards in a sidebar panel accessible while watching YouTube.

**Data**
- The system shall store each saved phrase together with its translation, the source video, the exact moment it was spoken, the save date, and whether its translation is complete.
- The system shall display saved cards in reverse-chronological order.
- The system shall support permanent deletion of individual cards.
- For anonymous and free registered users, the system shall display the remaining card count toward the 100-card limit.
- The system shall block new saves and notify the user when the 100-card limit is reached.

**Sidebar panel**
- The sidebar shall display saved phrase cards from all videos.
- The sidebar shall include a "Current video only" toggle that filters the list to cards captured from the video currently being watched.
- The "Current video only" toggle shall update automatically when the user navigates to a different video.

### 4.6 Translation

The system shall automatically display a translation of the selected phrase when the phrase card opens.

- Translation shall appear on the phrase card at the moment of selection, before the user decides to save.
- Translation shall be rendered in the user's configured native language (see 4.10 Settings).
- Translation shall be fetched through the backend proxy and cached to avoid redundant requests.
- The translation shall be stored alongside the phrase when saved, so it is available in the sidebar without a second API call.
- If the translation service is unavailable at save time, the card shall be saved immediately and marked as awaiting translation. The system shall automatically retry and fill in the translation when the service becomes available.
- Cards awaiting translation shall display a visual indicator until the translation is filled.

### 4.7 Account and Sync

The system shall support optional account creation and cloud sync via Supabase.

- Account creation and sign-in shall be optional; the extension must be fully functional without an account, using local storage.
- The system shall provide sign-up and sign-in using Supabase authentication, with two methods: email + password, and Google OAuth.
- Email + password sign-up shall require email confirmation: the account is not active and cannot sign in until the user enters the code from the confirmation email. Google accounts arrive pre-verified and need no separate confirmation.
- The system shall let a user who forgot their password request a reset code by email and set a new password by entering that code. (Not applicable to Google-only accounts.)
- The system shall store phrase data in the cloud for registered users.
- Upon first sign-in, the system shall upload all local storage cards to the cloud account, skipping any card that already exists in the account (the same phrase from the same video moment). First-sign-in upload runs after the first *successful* sign-in (i.e. after email confirmation for email/password accounts).
- After sign-in, the cloud account is the source of truth; cards shall load from the cloud on supported devices, providing cross-device access.
- A signed-in session shall persist across access-token expiry: the system shall refresh it transparently, without asking the user to sign in again. The user is signed out only on explicit Sign out or when the session can no longer be refreshed.
- **Deferred:** multi-device offline merge, SRS-state synchronization, and last-write-wins conflict resolution are target-stage features and are not implemented in MVP.

### 4.8 Subscription and Tier Management

The system shall enforce tier-based card limits and manage subscription state via Stripe.

- The system shall enforce a 100-card limit for anonymous and registered free users.
- The system shall grant unlimited card storage to subscribed users.
- The system shall present an Upgrade action that opens a Stripe hosted Payment Link. Upgrading requires a signed-in account (the payment is tied to the account); a signed-out user is routed to sign-up / sign-in before the Payment Link opens.
- A Stripe webhook shall update the user's subscription status in Supabase upon successful payment.
- The system shall reflect an active subscription by removing the card limit for that account.
- The system shall let a subscribed user manage or cancel the subscription themselves by opening the payment provider's billing portal (Stripe Customer Portal) from the extension; no in-extension billing form is provided. A cancellation made there flows back through the same subscription webhook.
- When a subscription ends, the system shall revert the account to the free tier. Existing cards remain accessible; new saves are blocked while the account is over the 100-card limit.
- **Deferred:** archival of cards above 100 and the 30-day resubscription grace period are target-stage features and are not implemented in MVP.

### 4.10 Settings

The system shall expose a user-configurable settings panel accessible from the YouTube sidebar.

- The settings panel shall be accessible from the YouTube sidebar while watching a video.
- Settings changes shall take effect immediately without requiring a page reload.
- Settings shall be persisted in browser extension storage and survive page reloads and browser restarts.
- For registered users, settings shall sync to the cloud alongside phrase data.
- The system shall expose the following configurable options:

| Setting | Options | Default |
|---|---|---|
| Native language | Searchable supported-language list | None (prompt on first use) |
| Hover-to-pause | On / Off | Off |

- The native language setting controls the target language for all translations displayed in the extension.
- The supported-language list is a fixed set defined by the system. The picker shall let the user type to filter the list (the set of languages is long), and shall only offer languages the system can translate to.
- If no native language is configured, the system shall prompt the user to choose it from the supported-language list on their first phrase selection, before the translation is shown. There is no automatic detection or pre-filled suggestion in MVP.

---

## 5. Non-functional Requirements

### Performance
- The phrase card overlay must appear within 500 ms of text selection.
- When hover-to-pause is enabled, the video must pause within 300 ms of the cursor entering the subtitle area.
- Same-video replay: seek must complete and playback must begin within 1 second.
- Translation must appear on the phrase card within 500 ms for a cached result and within 2 seconds for a fresh request. A loading indicator must be shown while the request is in flight.
- The content script memory footprint must not exceed 50 MB during a typical YouTube session.
- All sync and translation API calls must be non-blocking; no background network request may freeze the extension UI.

### Reliability
- The save confirmation must not be shown until the local storage write (for anonymous users) or the local cache write completes successfully. Cloud sync is fire-and-forget and must not block the confirmation.
- If the translation service is unavailable, the extension must still allow phrase capture and save; the translation is filled in automatically when the service recovers (see 4.6).
- If cloud sync is unavailable, the extension must continue to function fully using local storage; sync resumes automatically when connectivity is restored, with no local changes lost.
- When a network-dependent action fails, the extension must surface a non-blocking message and preserve the user's data locally; an error must never block phrase capture or replay.
- If the content script cannot detect subtitle elements, the sidebar must display a "Subtitles not detected" message.
- The extension must handle YouTube DOM changes and SPA navigation without crashing.
- All existing phrase cards must remain accessible after an extension update; schema changes must be handled via migration without data loss.

### Security
- User credentials and auth tokens must not be stored in plaintext. Auth tokens must be stored in `chrome.storage.local` and must not be accessible to page JavaScript.
- All cloud data in transit must use HTTPS.
- The extension must request only the minimum browser permissions necessary.
- The translation API key must not be embedded in client-side code; translation calls must be proxied through the backend.
- All user-generated content (phrase text, video titles) must be rendered as plain text, never as HTML, to prevent XSS injection into the YouTube page.
- The user must be informed that selected phrase text is sent to a third-party translation service; this must be disclosed in the privacy policy.

### Compatibility
- The extension must function correctly and identically on Chrome (MV3, desktop, minimum version 88) and Firefox (desktop, minimum version 109).
- Safari and mobile browsers are out of scope for MVP.

---

## 6. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC-01 | Selecting text in an active YouTube subtitle triggers a phrase card overlay within 500 ms. |
| AC-02 | Pressing Replay seeks the player to the phrase timestamp (±1 second) and resumes playback. |
| AC-03 | Pressing Save stores the phrase with its translation, source video, the exact moment it was spoken, and the save date. |
| AC-04 | The saved phrase list displays all saved cards in reverse-chronological order. |
| AC-05 | Clicking a phrase card in the list navigates to the video at the correct timestamp and plays it. |
| AC-06 | Deleting a phrase card removes it permanently from storage. |
| AC-07 | The phrase card overlay does not block video controls and can be dismissed with a single click or Esc. |
| AC-13 | When hover-to-pause is enabled, hovering over the subtitle area pauses the video within 300 ms. |
| AC-14 | Moving the cursor away from the subtitle area resumes playback from the paused position. |
| AC-15 | When the 100-card limit is reached, the Save action is disabled and a limit indicator is shown to the user. |
| AC-20 | Signing in for the first time uploads all local storage cards to the user's cloud account. |
| AC-21 | First-sign-in upload skips cards that already exist in the account (the same phrase from the same video moment); no duplicates appear. |
| AC-37 | The settings panel is accessible from the YouTube sidebar while watching a video. |
| AC-38 | Settings changes take effect immediately without a page reload. |
| AC-39 | Settings persist across page reloads and browser restarts. |
| AC-48 | On first phrase selection with no native language configured, the extension prompts the user to choose the translation language from the searchable supported list (type to filter) before the phrase card shows a translation. No automatic detection or pre-fill. |
| AC-49 | The phrase card displays an automatic translation in the configured native language within 2 seconds of selection (within 500 ms when cached), with a loading indicator while in flight. |
| AC-50 | A user can sign up and sign in with Supabase authentication; after sign-in, cards load from the cloud account. |
| AC-51 | Subscribing via the Stripe Payment Link (while signed in) removes the 100-card limit for the account after the webhook confirms payment. A signed-out user invoking Upgrade is routed to sign-up / sign-in first. |
| AC-52 | A signed-in user stays signed in across token expiry without re-entering credentials; the extension signs the user out only on explicit Sign out or an unrecoverable session. |
| AC-53 | When a subscription ends, the account reverts to the free tier; existing cards remain viewable and new saves are blocked while over the 100-card limit. |
| AC-54 | A subscribed user can open the Stripe Customer Portal from the extension and cancel the subscription there; once the cancellation webhook is processed, the account reverts to the free tier per AC-53. |
| AC-55 | A user who signed up with email and password can request a password-reset code by email and set a new password by entering that code, after which they can sign in with the new password. |
| AC-56 | A user can sign up and sign in with Google; after sign-in, cards load from the cloud account exactly as for an email/password account. |
| AC-57 | An email/password sign-up cannot sign in until the code from the confirmation email is entered; the first-sign-in local→cloud upload runs only after that first confirmed sign-in. |
| AC-58 | The "Current video only" toggle filters the sidebar to cards from the current video and updates automatically when the user navigates to a different video. |
| AC-59 | A card saved while translation was unavailable (`pending`) shows a pending indicator and is automatically filled with a translation, in the language stored on the card, once the service is reachable again. |
| AC-60 | For a registered user, a settings change (native language, hover-to-pause) is persisted to the cloud and is reflected after signing in on another device. |
| AC-61 | For anonymous and free registered users, the sidebar displays the number of saved cards remaining before the 100-card limit, and the count updates as cards are saved or deleted. |
| AC-62 | When hover-to-pause is turned off in settings, hovering over the subtitle area does not pause the video; turning it on restores the pause-on-hover behavior. |
