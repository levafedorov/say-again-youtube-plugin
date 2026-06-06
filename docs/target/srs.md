# SRS — SayAgain YouTube Extension
**Updated:** 2026-06-06 | **Status:** Draft

---

## 1. Constraints

| ID | Constraint |
|---|---|
| CON-01 | The extension must work on YouTube.com in Chrome (Manifest V3). Firefox support is out of scope for v1. |
| CON-03 | Phrase capture requires YouTube subtitles or closed captions to be available and enabled. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. |

---

## 2. Acceptance Criteria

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

## 3. Out of Scope

- Spaced repetition scheduling
- Flashcard export (Anki, CSV)
- Audio clip extraction or download
- Translation or dictionary lookup
- Cloud sync or multi-device support
- Support for non-YouTube video platforms
- Firefox or Safari support
