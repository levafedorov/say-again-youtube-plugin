> **Historical — superseded. The current design is docs/mvp/dd.md DD-23; the trade-off
> history is docs/mvp/considerations.md T-10 (RESOLVED 2026-07-25).** Kept because it is
> cited from frozen stage docs / story files.
Updated: 2026-07-26

# Cross-Video Navigation — Known Limitation

## Prototype behavior

When the user clicks Play on a phrase saved from a different video, the extension uses
`window.location.href` which causes a full page reload. Saved phrases survive the
reload via `sessionStorage`.

## What was tried

- **Programmatic `<a>.click()`** — YouTube checks `event.isTrusted`; programmatic clicks
  return `isTrusted: false` and are ignored by their SPA router.
- **`history.pushState` + `PopStateEvent('popstate')`** — YouTube's router does not
  respond to synthetic `popstate` events; full reload fallback triggered every time.

## Root cause

YouTube's SPA router intercepts only genuine user-initiated navigation events
(`isTrusted: true`). There is no public API to trigger client-side video navigation
from a content script.

**Superseded (2026-07-25, DD-23 / T-10).** This root cause was wrong: the spike only ever
tested synthetic `popstate`/`pushState`, which the router genuinely ignores because it does
not listen to history at all — it listens for a **`yt-navigate` event carrying a navigation
endpoint object**, which a content script *can* dispatch from its isolated world. No
`isTrusted` gate is involved. Cross-video deck replay from a watch page is in-page since
Story 11.3; the full reload survives only where there is no player to navigate within
(the dashboard deck).

## Impact

Cross-video replay causes a full page reload (~1–2 s extra). State is preserved via
`sessionStorage`. The core hypothesis (capture + replay across videos) is still
validated.

## Resolution for MVP

Once a backend exists, phrases are stored in DB and fetched fresh on every page load.
Cross-video navigation type (SPA vs reload) becomes irrelevant for state persistence.
Smooth SPA navigation is a nice-to-have, not a blocker.
