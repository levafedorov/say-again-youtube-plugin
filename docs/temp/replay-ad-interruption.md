> **Historical — both questions below are answered.** The first (ads on cross-video
> replay) is recorded as a known risk in `docs/mvp/dd.md` §9, and the deck-jump path that
> replaced full page loads is **DD-23**. The second (what to do while an ad runs) grew
> into a design decision of its own: **DD-21, ad quiescence** (UN-63, `mvp/srs.md` §4.16,
> AC-87/AC-88, shipped in Epic 10.2) — during an ad the extension leaves the subtitle
> area alone entirely and a saved card's seek for the current video is deferred until the
> ad ends. Kept because it is cited from frozen stage docs / story files.
# Replay and Ad Interruption Risk

**Updated:** 2026-07-31

## Risk

Free YouTube users may see ads before replay begins, especially when opening a phrase from a different video or a new session. Same-video replay is likely to feel smoother — the player only seeks within an already-loaded video. Cross-video replay (navigating to a different video's timestamp) may trigger pre-roll ads.

The extension does not control YouTube's ad behavior.

## Implications

- Cross-video review sessions (library page with iframe player) are most exposed to this risk.
- User expectations should be managed: same-video replay feels instant; cross-video replay may require waiting through an ad.

## What needs to be addressed

- Consider whether to surface a note in the review UI when a card is from a different video.
- Evaluate whether MVP should limit review to sidebar-only (same-page video) to avoid cross-video ad interruptions as a first version.
