import { onScopeDispose } from 'vue'

// A custom, rounded, soft-blue highlight drawn behind the CURRENTLY-SELECTED strip text
// while the user drags to pick a phrase — replacing the browser's square, hard-blue
// ::selection (which the strip CSS sets transparent). The native ::selection can't be
// rounded or padded (only its colour is stylable), so we render our own.
//
// DELIBERATELY self-contained: it owns exactly ONE overlay layer inside the host it's given
// and ONE `selectionchange` listener, reads geometry only, and touches nothing else — no
// capture, hover, loop, or store state. It only ever draws into (and clears) its own layer,
// and only for selections that live inside that host, so it can't affect selections or
// behaviour anywhere else on the page. Auto-cleans on scope dispose.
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

export function useSelectionHighlight(getHost: () => HTMLElement | null | undefined): void {
  let layer: HTMLDivElement | null = null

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

  function clear(): void {
    layer?.replaceChildren()
  }

  function selectionOf(host: HTMLElement): Selection | null {
    const root = host.getRootNode() as (ShadowRoot | Document) & { getSelection?: () => Selection | null }
    return typeof root.getSelection === 'function' ? root.getSelection() : window.getSelection()
  }

  function update(): void {
    const host = getHost()
    if (!host) return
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
    layer?.remove()
    layer = null
  })
}
