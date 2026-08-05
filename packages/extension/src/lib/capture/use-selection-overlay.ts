import { onScopeDispose } from 'vue'
import { getSelectionWithin } from '../platform/shadow-selection'

// Presentation + UX for a drag-selection on the strip. Two things, both driven by one
// `selectionchange` listener and only while a selection lives INSIDE the given host:
//   1. A custom, rounded, soft-blue highlight drawn on top of the selected text, replacing
//      the browser's square, hard-blue ::selection (which the strip CSS sets transparent) —
//      ::selection can't be rounded/padded (only its colour is stylable), so we render ours.
//   2. While the selection is live, the host is made pointer-active (pointer-events:auto +
//      cursor:pointer). The current-line pill is a small centred island in a big player
//      (especially theater/fullscreen), so a selecting drag easily overshoots it; without
//      this the drag falls through to the video, which mid-drag flips the cursor to a text
//      caret and drops the selection. Holding the whole strip band pointer-active keeps an
//      overshoot ON the strip — pointer cursor, selection held to the nearest text — at any
//      player size. Reverted the instant the selection clears, so the band's normal
//      click-through (finding #1) is untouched except during an active selection.
//
// DELIBERATELY self-contained: it owns exactly ONE overlay layer inside the host, ONE
// `selectionchange` listener, and only ever toggles that host's own pe/cursor — no capture,
// hover, loop, or store state, and only for selections inside the host. Auto-cleans on
// scope dispose.
//
// The look: one merged plaque per visual row (so a multi-word selection reads as one
// continuous band, not per-word boxes), softly padded and rounded — as light as the strip's
// warm-sand current-word pill, but blue. Drawn as a TRANSLUCENT wash ON TOP of the text
// (not behind it): the current line sits on a near-opaque black plate, so a plaque behind
// the reel would be hidden there — an on-top translucent plaque stays visible on every line
// while the text still reads through it.
const HIGHLIGHT_BG = 'rgba(126, 178, 255, 0.4)'
const RADIUS_PX = 6
const PAD_X_PX = 4
const PAD_Y_PX = 1

interface Plaque {
  left: number
  top: number
  width: number
  height: number
}

// Merge the range's client rects (one per inline box → several per line) into ONE box per
// visual row, so each line of the selection becomes a single continuous plaque.
function mergeRowRects(rects: DOMRect[]): Plaque[] {
  const rows: Plaque[] = []
  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue
    // Same row = vertical centres within half a line height of each other.
    const row = rows.find((x) => Math.abs(x.top + x.height / 2 - (r.top + r.height / 2)) < r.height * 0.5)
    if (row) {
      const right = Math.max(row.left + row.width, r.left + r.width)
      row.left = Math.min(row.left, r.left)
      row.top = Math.min(row.top, r.top)
      row.height = Math.max(row.height, r.height)
      row.width = right - row.left
    } else {
      rows.push({ left: r.left, top: r.top, width: r.width, height: r.height })
    }
  }
  return rows
}

export function useSelectionOverlay(getHost: () => HTMLElement | null | undefined): void {
  let layer: HTMLDivElement | null = null
  // The host whose pe/cursor we overrode while a selection was live, so we can revert it.
  let heldHost: HTMLElement | null = null

  function ensureLayer(host: HTMLElement): HTMLDivElement {
    if (layer && layer.parentElement === host) return layer
    layer?.remove()
    layer = document.createElement('div')
    // Fills the host, ignores pointer events, and sits ON TOP of the text (appended last +
    // a high z-index) so it shows over the current line's opaque black plate; the plaque's
    // translucency keeps the text readable through it.
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5;'
    host.appendChild(layer)
    return layer
  }

  // Hold the strip band pointer-active so an overshooting selection drag stays on the strip
  // (pointer cursor, selection held) instead of falling onto the video (which flips to a
  // text caret). Only the empty band is affected — the text lines are already pe:auto.
  function holdHost(host: HTMLElement): void {
    host.style.pointerEvents = 'auto'
    host.style.cursor = 'pointer'
    heldHost = host
  }

  function releaseHost(): void {
    if (!heldHost) return
    heldHost.style.pointerEvents = ''
    heldHost.style.cursor = ''
    heldHost = null
  }

  function clear(): void {
    layer?.replaceChildren()
    releaseHost()
  }

  // The one home for how a selection inside a shadow tree is read
  // (lib/platform/shadow-selection.ts, DD-33). This used to carry its own copy of
  // `root.getSelection?.() ?? window.getSelection()` — the same expression as the strip's
  // capture handler and the native-caption handler, in three files, each of which would
  // have to be found and corrected the day an engine changes what it returns. The seam
  // verifies the selection really is anchored in this root before handing it back.
  function selectionOf(host: HTMLElement): Selection | null {
    return getSelectionWithin(host.getRootNode() as ShadowRoot | Document)
  }

  function update(): void {
    const host = getHost()
    // Host gone (strip yielded mid-selection) → drop any held pe:auto/cursor + plaques so
    // nothing is left in a dirty state if that host ever returns.
    if (!host) {
      clear()
      return
    }
    const sel = selectionOf(host)
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      clear()
      return
    }
    const range = sel.getRangeAt(0)
    // Only OUR strip's selection gets the treatment; anything else clears our layer.
    if (!host.contains(range.commonAncestorContainer)) {
      clear()
      return
    }
    holdHost(host)
    const el = ensureLayer(host)
    const origin = el.getBoundingClientRect()
    const plaques = mergeRowRects(Array.from(range.getClientRects()))
    el.replaceChildren(
      ...plaques.map((p) => {
        const div = document.createElement('div')
        // Viewport rect → layer-local coords, softly padded + rounded.
        div.style.cssText =
          `position:absolute;` +
          `left:${p.left - origin.left - PAD_X_PX}px;top:${p.top - origin.top - PAD_Y_PX}px;` +
          `width:${p.width + PAD_X_PX * 2}px;height:${p.height + PAD_Y_PX * 2}px;` +
          `background:${HIGHLIGHT_BG};border-radius:${RADIUS_PX}px;`
        return div
      }),
    )
  }

  document.addEventListener('selectionchange', update)
  onScopeDispose(() => {
    document.removeEventListener('selectionchange', update)
    releaseHost()
    layer?.remove()
    layer = null
  })
}
