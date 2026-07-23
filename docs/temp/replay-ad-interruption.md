> **Historical — conclusion recorded in docs/mvp/dd.md u00a79.** Kept because it is cited from frozen stage docs / story files.
# Replay and Ad Interruption Risk

**Created:** 2026-06-11

## Risk

Free YouTube users may see ads before replay begins, especially when opening a phrase from a different video or a new session. Same-video replay is likely to feel smoother — the player only seeks within an already-loaded video. Cross-video replay (navigating to a different video's timestamp) may trigger pre-roll ads.

The extension does not control YouTube's ad behavior.

## Implications

- Cross-video review sessions (library page with iframe player) are most exposed to this risk.
- User expectations should be managed: same-video replay feels instant; cross-video replay may require waiting through an ad.

## What needs to be addressed

- Consider whether to surface a note in the review UI when a card is from a different video.
- Evaluate whether MVP should limit review to sidebar-only (same-page video) to avoid cross-video ad interruptions as a first version.
