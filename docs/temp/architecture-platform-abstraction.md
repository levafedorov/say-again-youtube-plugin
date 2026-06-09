Updated: 2026-06-09

# Architecture — Platform Abstraction

Design notes for future-proofing the architecture without over-engineering the current build.

---

## VideoPlayerAdapter (for future Bilibili support)

YouTube-specific logic must be isolated behind an adapter interface so other platforms can be added later without touching business logic.

**What goes into the adapter:**
- Detecting subtitle elements in the DOM
- Extracting text and timestamp from a subtitle selection
- Seeking to a timestamp and triggering playback
- Detecting video ID and title from the current page
- Handling SPA navigation (URL changes without full reload)

**What lives above the adapter (platform-agnostic):**
- Phrase store, phrase card, sidebar, spaced repetition, export, sync

**Design decision:**
Define a `VideoPlayerAdapter` interface in MVP. The YouTube content script implements it. When Bilibili is added, a second content script implements the same interface. No business logic changes.

```ts
interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): void
  getCurrentVideoInfo(): { videoId: string; videoTitle: string; videoUrl: string }
  navigateTo(videoUrl: string, timestamp: number): void
  getSubtitleContainer(): Element | null
}
```

---

## API-First Backend (for future mobile / standalone clients)

The backend must expose a standard REST (or GraphQL) API with no extension-specific coupling.

**What this means in practice:**
- Authentication via standard tokens (JWT or OAuth), not browser-extension-specific storage
- All phrase CRUD, sync, merge, and subscription state exposed as API endpoints
- Extension, future mobile app, and future web app are all just clients of the same API

**What to avoid:**
- Endpoints that assume the caller is a browser extension
- Business logic embedded in extension-side code that would need to be duplicated for other clients

---

## What is NOT being planned for now

- AI-generated content (explanations, quizzes, example sentences) — no architectural decisions required at this stage
- Bilibili-specific implementation — only the adapter interface boundary matters now
- Mobile app — only the API contract boundary matters now
