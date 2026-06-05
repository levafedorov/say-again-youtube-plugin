# URS — SayAgain YouTube Extension
**Updated:** 2026-06-05 | **Status:** Draft

---

## 1. Purpose

SayAgain is a browser extension for YouTube. It lets a language learner select any phrase from a video, instantly replay the moment it was spoken, and save it as a phrase card linked to the exact timestamp. The goal is a personal, replayable phrase library built from real videos.

---

## 2. Users

| User | Description |
|---|---|
| Language Learner | Primary user. Watches YouTube to study a foreign language. Wants to capture and revisit natural speech. |

No account system is required for the initial version. Data is stored locally in the browser.

---

## 3. User Needs

| ID | Need |
|---|---|
| UN-01 | While watching a video, I need to select a phrase from subtitles or on-screen text without leaving the video. |
| UN-02 | I need to immediately hear how the phrase was spoken before deciding to save it. |
| UN-03 | I need to save a phrase so I can come back to it later. |
| UN-04 | I need the saved phrase to stay connected to the exact moment in the video where it appeared. |
| UN-05 | I need to browse all my saved phrases in one place. |
| UN-06 | I need to replay any saved phrase directly from my phrase list, returning to the original video moment. |
| UN-07 | I need to remove saved phrases I no longer want. |
| UN-08 | I need to configure how much context is captured around a selected phrase — either the phrase only, or a configurable number of surrounding subtitle sentences. |
| UN-09 | I need to configure whether the video stops at the end of a replay or continues playing, so I can choose between focused review and uninterrupted watching. |

---

## 4. User Stories

**Capture flow**

- As a learner, when I select a word or phrase from YouTube subtitles, a phrase card appears so that I can take action on it without disrupting playback.
- As a learner, I can press Replay on the phrase card so the video jumps back to the phrase's timestamp and plays it again.
- As a learner, I can press Save on the phrase card so the phrase is stored with its video title, URL, timestamp, and today's date.
- As a learner, I can dismiss the phrase card so the video continues without saving anything.

**Configuration flow**

- As a learner, I can open extension settings and choose the capture mode: phrase only, or phrase with surrounding context.
- As a learner, when context mode is enabled, I can set how many sentences before and after the selected phrase are included, so the saved card and replay cover the full context I want.
- As a learner, I can configure whether the video pauses at the end of a replay or continues playing, so I can decide between focused review and uninterrupted watching.

**Review flow**

- As a learner, I can open my saved phrase list from the extension icon so I can see all phrases I have collected.
- As a learner, I can click any saved phrase card so the video opens (or switches) to the exact timestamp and plays the phrase.
- As a learner, I can delete a saved phrase from the list so my collection stays relevant.

---

## 5. Constraints

| ID | Constraint |
|---|---|
| CON-01 | The extension must work on YouTube.com in Chrome (Manifest V3). Firefox support is out of scope for v1. |
| CON-02 | All phrase data is stored locally using the browser's storage API. No server, no account, no sync. |
| CON-03 | Phrase capture requires YouTube subtitles or closed captions to be available and enabled. |
| CON-04 | The extension must not interrupt or block video playback during normal use. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. |
| CON-06 | The extension must not collect or transmit any user data externally. |

---

## 6. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC-01 | Selecting text in an active YouTube subtitle triggers a phrase card overlay within 500 ms. |
| AC-02 | Pressing Replay seeks the player to the phrase timestamp (±1 second) and resumes playback. |
| AC-03 | Pressing Save stores: phrase text, video title, video URL, timestamp (seconds), and save date. |
| AC-04 | The saved phrase list displays all saved cards in reverse-chronological order. |
| AC-05 | Clicking a phrase card in the list navigates to the video at the correct timestamp and plays it. |
| AC-06 | Deleting a phrase card removes it permanently from local storage. |
| AC-07 | The phrase card overlay does not block video controls and can be dismissed with a single click or Esc. |
| AC-08 | The settings panel exposes a capture mode toggle: "phrase only" vs "with context". |
| AC-09 | In context mode, the user can set a context window of 1–5 sentences before and after the selected phrase. The default is 1 sentence on each side. |
| AC-10 | The saved phrase card and the Replay action both reflect the configured context window, not just the raw selected text. |
| AC-11 | The settings panel exposes a post-replay behavior toggle: "pause after replay" vs "continue playing". |
| AC-12 | When "pause after replay" is on, the player stops at the end of the replayed segment. When off, playback continues normally from that point. |

---

## 7. Out of Scope (prototype)

- Spaced repetition scheduling
- Flashcard export (Anki, CSV)
- Audio clip extraction or download
- Translation or dictionary lookup
- Cloud sync or multi-device support
- Support for non-YouTube video platforms
- Firefox or Safari support
