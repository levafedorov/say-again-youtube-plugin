> **Historical — conclusion recorded in docs/mvp/dd.md u00a79.** Kept because it is cited from frozen stage docs / story files.
Updated: 2026-06-07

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

## Impact

Cross-video replay causes a full page reload (~1–2 s extra). State is preserved via
`sessionStorage`. The core hypothesis (capture + replay across videos) is still
validated.

## Resolution for MVP

Once a backend exists, phrases are stored in DB and fetched fresh on every page load.
Cross-video navigation type (SPA vs reload) becomes irrelevant for state persistence.
Smooth SPA navigation is a nice-to-have, not a blocker.
