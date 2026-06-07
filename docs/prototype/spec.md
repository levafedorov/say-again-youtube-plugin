# Prototype Spec — SayAgain

**Updated:** 2026-06-07

---

## Purpose

Validate core technical feasibility and basic user interaction before investing in full product development.

---

## Core Features

1. User highlights a word or phrase in YouTube subtitles → a phrase card appears with Play and Save buttons.
2. User presses Play on the card → video seeks to the highlighted moment and replays it.
3. User saves a phrase → it appears in a persistent sidebar panel. Clicking Play on a saved phrase navigates to that video moment — seeks within the same video, or switches to the source video via YouTube SPA navigation without a page reload.

---

## Hypotheses

**Technical**

1. We can reliably intercept text selection from YouTube subtitle elements and link it to the correct video timestamp. *Confirmed when:* the phrase card appears with the correct text and Play seeks to the correct moment.
2. We can return to a saved moment from a different video context without a page reload. *Confirmed when:* clicking a saved phrase in the sidebar switches the YouTube video and seeks to the timestamp within the SPA.

**Product**

1. A user unfamiliar with the product can complete the full flow (capture → replay → save → replay from sidebar) without instruction. *Confirmed when:* one person unfamiliar with the product completes the flow independently.

---

## Definition of Done

- All three core features work end-to-end.
- The full user flow is completable without developer assistance.
- No critical errors or crashes during normal use.
- Both technical hypotheses can be confirmed or denied.

---

## Tech Stack

| Layer | Choice |
|---|---|
| Builder | WXT |
| UI Framework | Vue 3 |
| UI Components | Headless UI |
| State | Pinia (in-memory, persists for the duration of the YouTube tab session) |
| Backend | None |
| Storage | None — prototype uses in-memory Pinia state only |

---

## Interface

- Minimal, intuitive overlay components rendered above YouTube's z-index layer.
- **Phrase card:** appears on text selection in the subtitle area. Contains selected phrase, Play and Save buttons. Dismissible.
- **Sidebar panel:** persistent collapsible overlay on the right side of the video. Lists saved phrases with Play buttons.
- If subtitles are disabled, a notification prompts the user to enable them.

---

## Architecture Sketch

```
YouTube Page (content script injected by WXT)
│
├── Subtitle Selection Listener
│   Detects text selection within YouTube subtitle DOM elements.
│   Extracts: selected text, current video timestamp.
│
├── Phrase Card (Vue3 component)
│   Renders as overlay on text selection.
│   Play  → seeks YouTube player to timestamp.
│   Save  → adds phrase to Pinia store.
│   Dismiss → removes card.
│
├── Sidebar Panel (Vue3 component)
│   Persistent collapsible overlay, right side.
│   Reads saved phrases from Pinia store.
│   Play on saved phrase:
│     Same video     → seek to timestamp directly.
│     Different video → update YouTube URL via SPA navigation (no page reload).
│
└── Pinia Store
    Holds saved phrases: { text, videoUrl, videoTitle, timestamp }
    Persists in memory for the duration of the tab session.
```

**YouTube player control:**
Seeking is performed via YouTube's native player API, accessible from the content script context.

**Cross-video navigation:**
YouTube is a SPA — updating the video URL within the tab triggers client-side navigation without a full page reload. The extension sets the URL with a timestamp parameter (`?t=seconds`), which YouTube handles natively.
