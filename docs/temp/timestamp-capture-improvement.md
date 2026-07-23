> **Historical — superseded by the json3 timedtext work (_bmad-output/implementation-artifacts/capture-timing-spike.md, T-23/T-24).** Kept because it is cited from frozen stage docs / story files.
Updated: 2026-07-23

# Timestamp Capture — Improvement Ideas

## Current approach (prototype-1)

Timestamp is captured as `currentTime - REPLAY_OFFSET_SEC` (constant = 3 s) at the moment the user releases the mouse after selecting subtitle text.

**Problem:** the offset is a fixed guess. Subtitle appearance lead time varies by video (0–3 s), and user selection speed varies (fast user = too far back, slow user = still misses).

## Variant 2 — MutationObserver-based caption timestamp

Capture the video timestamp in the moment a caption segment **appears in the DOM**, not when the user selects it. This gives the true start-of-phrase time independent of user reaction speed.

### How it would work

```ts
// In useSubtitleSelection.ts or a dedicated useSubtitleTimestamps.ts

const segmentTimestamps = new WeakMap<Element, number>()

const observer = new MutationObserver((mutations) => {
  for (const m of mutations) {
    for (const node of m.addedNodes) {
      if (!(node instanceof Element)) continue
      const segments = node.matches('.ytp-caption-segment')
        ? [node]
        : [...node.querySelectorAll('.ytp-caption-segment')]
      for (const seg of segments) {
        segmentTimestamps.set(seg, video.currentTime)
      }
    }
  }
})

observer.observe(captionContainer, { childList: true, subtree: true })
```

When the user selects text, find the `.ytp-caption-segment` that contains the selection anchor and look up its timestamp in `segmentTimestamps`. Fall back to `currentTime - REPLAY_OFFSET_SEC` if not found.

### Trade-offs

| | Current (offset) | MutationObserver |
|---|---|---|
| Accuracy | ±2 s depending on user speed | ~0 s, independent of user |
| Complexity | trivial | moderate |
| Robustness | always works | depends on MutationObserver timing |
| When to add | — | MVP |

### Suggested implementation stage

MVP. The prototype constant (3 s) is good enough to validate the replay hypothesis.
