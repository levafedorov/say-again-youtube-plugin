Completed: 2026-06-07

# Prototype Complete — SayAgain

## What was built

A working Chrome extension that lets users select text from YouTube subtitles, capture the moment as a phrase with timestamp, save it to a sidebar panel, and replay it from any video.

## Core flow validated

- Text selection from YouTube subtitles → phrase card with Play / Save
- Play on card → video seeks to captured timestamp (with 7s offset)
- Save → phrase appears in sidebar panel
- Replay from sidebar → seeks within same video, or navigates to source video

## Key technical findings

- **Subtitle drag fix:** YouTube uses a JS mousemove-based drag, not HTML5 drag API. Fixed by blocking `mousemove` propagation in capture phase while mouse button is held inside the caption area. See `youtube-subtitle-drag-investigation.md`.
- **Shadow root + Teleport:** `<Teleport to="body">` does not work inside WXT shadow root UI — styles don't cross the shadow boundary. Fixed by rendering directly in the shadow root with `position: fixed`. See `shadow-root-teleport-issue.md`.
- **Cross-video navigation:** YouTube's SPA router ignores programmatic navigation (`isTrusted: false`). Cross-video replay uses `window.location.href` (full reload). Phrases survive via `sessionStorage`. See `docs/temp/cross-video-navigation.md`.

## Hypotheses outcome

| Hypothesis | Result |
|---|---|
| Can intercept subtitle selection and link to timestamp | Confirmed |
| Can navigate to saved moment without page reload (cross-video) | Partially — same-video works; cross-video requires full reload (sessionStorage preserves state) |

## Branch

`prototype-1` — merged into `main` on 2026-06-09.
