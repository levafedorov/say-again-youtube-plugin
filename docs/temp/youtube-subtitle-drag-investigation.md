> **Historical — promoted into docs/mvp/dd.md u00a74.3 and epics.md A-11.** Kept because it is cited from frozen stage docs / story files.
Updated: 2026-06-07

# YouTube Subtitle Drag — Investigation & Fix

## Problem

YouTube subtitle container (`.caption-window`) supports drag-to-reposition. When a user tries to click-drag to select text inside subtitles, the drag behavior fires instead and the subtitle box moves rather than text being selected.

## DOM structure

```html
<div class="ytp-caption-window-container">
  <div class="caption-window ... " draggable="true" style="touch-action: none; ...">
    <span class="captions-text">
      <span class="caption-visual-line">
        <span class="ytp-caption-segment">phrase text here</span>
      </span>
    </span>
  </div>
</div>
```

Key attributes on `.caption-window`:
- `draggable="true"` — enables HTML5 native drag (ghost image)
- `touch-action: none` — initially suggested Pointer Events, but turned out to be unrelated
- `style.left/top` — what YouTube updates during drag to reposition the element

## Investigation findings

### What we tried and why it failed

| Attempt | Why it failed |
|---|---|
| `stopPropagation` on `mousedown` at `.ytp-caption-window-container` capture | Event never reached `.ytp-caption-segment` → browser couldn't start text selection |
| Set `draggable="false"` via MutationObserver | YouTube resets the attribute; also drag movement is JS-based, not HTML5 drag |
| `stopPropagation` on `pointerdown` at window capture | YouTube doesn't use Pointer Events for drag — no effect |
| `preventDefault` on `dragstart` at window capture | Removes HTML5 ghost image but YouTube moves the element via `mousemove`, not via drag events |

### Confirmed event sequence (from console logs)

```
pointerdown | window capture   ← fires but YouTube ignores it for drag
mousedown   | window capture   ← YouTube reads this, sets drag state
mousedown   | window BUBBLE    ← still propagating (YouTube doesn't stopPropagation)
mousemove × N                  ← YouTube updates style.left/top here
dragstart   | window capture   ← HTML5 side effect of draggable="true"; target gets class ytp-dragging
mouseup     | window capture   ← YouTube clears drag state
```

### Root cause

YouTube's drag is a **JS mousemove-based implementation**:
1. `mousedown` → record start position
2. `mousemove` → update `element.style.left/top`
3. `mouseup` → stop

The `draggable="true"` attribute causes a HTML5 `dragstart` ghost image as a side effect, but the actual element movement happens in the `mousemove` handler.

## Fix (prototype-1)

Two-part fix in `useSubtitleSelection.ts`:

```ts
// 1. Block mousemove propagation while button is held in caption area.
//    YouTube's mousemove handler never fires → element doesn't move.
//    Browser text selection is OS-level and unaffected by stopPropagation.
let captionMouseDown = false

window.addEventListener('mousedown', (e) => {
  if (inCaption(e)) captionMouseDown = true
}, { capture: true })

window.addEventListener('mousemove', (e) => {
  if (captionMouseDown && e.buttons === 1) e.stopPropagation()
}, { capture: true })

window.addEventListener('mouseup', () => {
  captionMouseDown = false
}, { capture: true })

// 2. Cancel HTML5 native drag ghost image
window.addEventListener('dragstart', (e) => {
  if (inCaption(e)) e.preventDefault()
}, { capture: true })
```

## Additional CSS required

YouTube sets `user-select: none` and `cursor: pointer/grab` on subtitle elements. Without overriding these, the browser shows a hand cursor and text cannot be highlighted.

Inject into `document.head` from the content script:

```css
.ytp-caption-segment {
  user-select: text !important;
  cursor: text !important;
}
.caption-window {
  cursor: text !important;
}
```
