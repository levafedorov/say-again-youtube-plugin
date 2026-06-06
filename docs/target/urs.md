# URS — SayAgain YouTube Extension
**Updated:** 2026-06-06 | **Status:** Draft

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

## 5. User-Facing Constraints

| ID | Constraint |
|---|---|
| CON-02 | All phrase data is stored locally using the browser's storage API. No server, no account, no sync. |
| CON-04 | The extension must not interrupt or block video playback during normal use. |
| CON-06 | The extension must not collect or transmit any user data externally. |
