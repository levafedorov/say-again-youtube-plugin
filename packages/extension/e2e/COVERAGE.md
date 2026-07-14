# E2E coverage map

What each e2e test covers, grouped by spec file and mapped to the MVP story it
exercises. Run all with `pnpm --filter @say-again/extension e2e` (build first, or
use `e2e:build`). See `README.md` for how the harness loads the extension.

All tests drive the **built extension** loaded into a real Chromium against a
**local YouTube snapshot** (`pages/*.html`) served via route interception — no
live YouTube. Storage assertions read/seed `chrome.storage.local` through the
extension's service worker (in place of manual DevTools inspection).

## Shared helpers (`helpers.ts`)

| Helper | What it does |
|---|---|
| `storageGetAll` / `storageSet` / `storageClear` | Read / write / clear `chrome.storage.local` via the service worker. |
| `seedCards(makeCard/makeCards)` | Seed `local:cards` (+ `cards$` v1) before the page mounts, so the store hydrates from them. |
| `seedSettings` | Seed `local:settings` (+ `settings$` **v2**). Setting `native_language` stops the first-run prompt whose backdrop would block the Save/Play buttons. |
| `readCards` | Read the persisted cards array. |
| `openSidebar` | Open the sidebar (idempotent — already-open after a reload is fine). |
| `selectCaption` | Select the whole caption line via a real mouse **drag** (a native triple-click flakily selects one word) and wait for the phrase card. |

## Fixtures (`pages/`)

| File | Shape | Used for |
|---|---|---|
| `youtube-watch.html` | No player element | Degraded state (no captions/player). |
| `youtube-watch-player.html` | `#movie_player` + `<video>` + one caption line | The main capture/replay/save fixture. |
| `youtube-watch-player-novideo.html` | `#movie_player` + caption, **no** `<video>` | Replay-failure path (seek finds no video). |
| `youtube-watch-player-playing.html` | Player + caption + a `<video>` playing a live canvas MediaStream | Hover-to-pause behavior (real, shared paused state). |
| `youtube-watch-xss.html` | Player + caption with `< > & "` | Verbatim storage / literal rendering. |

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
| capture › selecting a caption line shows a phrase card with that text | Native drag-select (triple-click) → card shows the selected phrase + Play/Save. |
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
| save › Save shows a brief on-screen confirmation | **`test.fixme` — KI-1**: the "Saved." banner never paints (see considerations.md). Flip to `test` when fixed. |
| save › a saved card survives a page reload | Card still in storage + sidebar after reload. |
| save › a card saved on another video records that video id | Two saves on different `?v=` → two distinct `video_id`s. |
| save › dangerous characters are stored verbatim and rendered as text | `< > & "` stored exactly; rendered as literal text in the sidebar. |

### Story 1.5 — sidebar list & interactions — `sidebar.spec.ts`
| Test | Verifies |
|---|---|
| sidebar › shows saved cards newest-first | Seeded cards render in reverse-chronological order. |
| sidebar › empty-state message when there are no cards | "Select a subtitle phrase to save it here." |
| sidebar › deleting a card removes it from the list and storage | Delete button removes the card from the DOM and `local:cards`. |
| sidebar › current-video-only filter shows only this video’s cards and persists | Filter narrows the list to the current `?v=`; `local:ui.current_video_only` persisted. |
| sidebar › sidebar open state is restored after a reload | `local:ui.sidebar_open` persisted; sidebar re-opens on reload. |
| sidebar › Play on a card from another video navigates to that video | Cross-video Play → full navigation to that video's URL. |
| sidebar › dangerous characters in a card render as literal text | Seeded `< > & "` renders as text in the sidebar. |

### Story 1.6 — settings panel & hover behavior — `settings.spec.ts`, `hover.spec.ts`
| Test | Verifies |
|---|---|
| settings › opens with hover-to-pause OFF by default | Settings panel shows "Hover to pause"; the Reka switch is unchecked. |
| settings › toggling hover-to-pause persists and survives reload | Toggle → switch checked + `local:settings.hover_to_pause = true`; restored ON after reload. |
| hover › hovering a caption pauses the video, leaving resumes it (toggle ON) | With hover ON, mouseover the caption pauses the (playing) video; leaving resumes it. |
| hover › hovering does NOT pause when the toggle is OFF | With hover OFF, hovering the caption leaves the video playing. |

## Notes on media

`hover.spec.ts` and the two replay-seek tests use real media behavior:
- A **source-less `<video>` still holds an assigned `currentTime`** (HTML default
  playback position), so replay seek is asserted without any media file.
- `play()` on a source-less `<video>` **never settles** (don't `await` it) and
  its `paused` state isn't meaningful — so hover-to-pause uses a `<video>` fed by
  a live **canvas `captureStream()`**, whose native paused/play state is real and
  shared with the extension's isolated world. The context launches with
  `--autoplay-policy=no-user-gesture-required` so it starts playing.

## Still out of this pass (need a fake backend)

Epics 2–4 client flows (translation, pending retry, token refresh, upgrade/portal
tabs) — see the coverage-map artifact. These need a local fake backend on
`localhost:3000` returning scripted responses.
