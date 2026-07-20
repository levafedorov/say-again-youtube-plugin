import { onScopeDispose, ref, type Ref } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'

// The compiled component CSS lives in our main say-again-ui shadow root (WXT injects it
// there as a <style>). Content Teleported OUT of that shadow into a player host loses those
// styles, so each caption-layer host copies the same CSS into its own shadow — self-served
// live from the DOM, no cross-module plumbing.
function readMainShadowCss(): string {
  const root = document.querySelector('say-again-ui')?.shadowRoot
  if (!root) return ''
  return Array.from(root.querySelectorAll('style'))
    .map((s) => s.textContent ?? '')
    .join('\n')
}

// A pointer-events:none overlay host mounted INSIDE #movie_player, in the player's caption
// layer (position:absolute;inset:0 = the player rect), so it rides the player through
// scroll / theater / fullscreen with NO document coordinates. This is the ONE shared
// implementation of the technique the rolling-subtitle strip and the capture-popup / banner
// overlay both need — the two used to hand-roll IDENTICAL copies (create host + copy CSS +
// MutationObserver re-attach + rAF keep-alive). Their only real differences are passed in
// via `opts`:
//   • zIndex — the strip sits UNDER the chrome (20); the capture overlay ABOVE it (an
//     interaction surface).
//   • attr   — the marker attribute (e.g. 'data-sayagain-strip') so onOutsideClick / e2e
//     can find the host.
//   • anchor — optional: the strip inserts AFTER the native caption container so it mirrors
//     the native caption layer; the overlay just appends to the player root.
// The control-bar host (useControlBarHost) deliberately stays SEPARATE — it has a different,
// responsive wide/narrow placement policy, not this fill-the-player one.
//
// Teleport content into `mountEl`. `hostEl` is exposed so a caller can publish its own CSS
// custom properties on the host element (the strip's responsive --sa-strip-font /
// --sa-strip-inset metrics inherit from the host into the Teleported reel).
export function useCaptionLayerHost(
  adapter: Pick<VideoPlayerAdapter, 'getPlayerRoot'>,
  opts: {
    zIndex: number
    attr: string
    anchor?: () => Element | null | undefined
  },
): { mountEl: Ref<HTMLElement | null>; hostEl: Ref<HTMLElement | null> } {
  const mountEl = ref<HTMLElement | null>(null)
  const hostRef = ref<HTMLElement | null>(null)
  let hostEl: HTMLDivElement | null = null
  let styleEl: HTMLStyleElement | null = null
  let raf = 0
  let reattachObs: MutationObserver | null = null
  let observedPlayer: Element | null = null

  // Insert / re-insert only when detached (first mount or a YouTube wipe). When an `anchor`
  // is given and is itself a child of the player, insert right AFTER it (mirror the native
  // caption layer); otherwise append to the player root — the z-index stacks it the same.
  function attach(player: Element): void {
    if (!hostEl || hostEl.parentElement === player) return
    const anchor = opts.anchor?.()
    if (anchor && anchor.parentElement === player) anchor.after(hostEl)
    else player.appendChild(hostEl)
  }

  // Synchronous re-attach (no flash): YouTube re-renders the player and occasionally wipes
  // foreign children; a MutationObserver on the player's DIRECT children re-inserts our host
  // in the same task, before paint. Watch only the player's own childList (not subtree) so
  // the constant caption-window churn inside never triggers it. Re-pointed on a player swap.
  function observe(player: Element): void {
    if (observedPlayer === player) return
    observedPlayer = player
    reattachObs?.disconnect()
    reattachObs = new MutationObserver(() => attach(player))
    reattachObs.observe(player, { childList: true })
  }

  function ensure(): void {
    const player = adapter.getPlayerRoot()
    if (!player) return
    if (!hostEl) {
      hostEl = document.createElement('div')
      hostEl.setAttribute(opts.attr, '')
      // Fill the player box (the player is position:relative). Clicks pass through — the
      // Teleported content re-enables pointer-events on itself where it needs them.
      hostEl.style.cssText = `position:absolute;inset:0;pointer-events:none;z-index:${opts.zIndex};`
      const sr = hostEl.attachShadow({ mode: 'open' })
      styleEl = document.createElement('style')
      styleEl.textContent = readMainShadowCss()
      sr.appendChild(styleEl)
      const inner = document.createElement('div')
      sr.appendChild(inner)
      mountEl.value = inner
      hostRef.value = hostEl
    }
    // If the CSS copy landed empty (host created before WXT injected the say-again-ui
    // <style>), re-copy it the first frame it becomes available so the Teleported content is
    // never left unstyled (5.1 review finding #6). Idempotent — runs every keep-alive frame.
    if (styleEl && !styleEl.textContent) styleEl.textContent = readMainShadowCss()
    attach(player)
    observe(player)
  }

  // Idempotent per-frame keep-alive: covers first mount, a player element swap, and SPA
  // re-render. The MutationObserver is the primary (synchronous) re-attach; this is the
  // belt-and-suspenders safety net + the initial-create driver.
  function loop(): void {
    ensure()
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)

  onScopeDispose(() => {
    cancelAnimationFrame(raf)
    reattachObs?.disconnect()
    reattachObs = null
    hostEl?.remove()
    hostEl = null
    styleEl = null
    mountEl.value = null
    hostRef.value = null
    observedPlayer = null
  })

  return { mountEl, hostEl: hostRef }
}
