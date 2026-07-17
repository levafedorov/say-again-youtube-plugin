import { onScopeDispose, ref, type Ref } from 'vue'
import type { YouTubePlayerAdapter } from '../adapters/youtube-player-adapter'

// A caption-layer overlay host inside #movie_player — the same technique the rolling
// strip uses (RollingSubtitles.ensureStripHost), generalized so the capture popup can
// live OVER the video, centred, and follow fullscreen/scroll. It creates a shadow-root
// host as a child of the player, copies the main say-again-ui shadow CSS into it so
// Teleported content stays styled, and re-attaches synchronously via a MutationObserver
// if YouTube wipes the node. The host is pointer-events:none (clicks pass through to the
// video); Teleported content re-enables pointer-events on itself. `zIndex` places the
// host in the player's stacking context — the capture popup sits ABOVE the native chrome
// (an interaction surface), unlike the strip which sits under it.
function readMainShadowCss(): string {
  const root = document.querySelector('say-again-ui')?.shadowRoot
  if (!root) return ''
  return Array.from(root.querySelectorAll('style'))
    .map((s) => s.textContent ?? '')
    .join('\n')
}

export function usePlayerOverlayHost(
  adapter: YouTubePlayerAdapter,
  opts: { zIndex: number; attr: string },
): { mountEl: Ref<HTMLElement | null> } {
  const mountEl = ref<HTMLElement | null>(null)
  let hostEl: HTMLDivElement | null = null
  let styleEl: HTMLStyleElement | null = null
  let raf = 0
  let reattachObs: MutationObserver | null = null
  let observedPlayer: Element | null = null

  function attach(player: Element): void {
    if (!hostEl || hostEl.parentElement === player) return
    player.appendChild(hostEl)
  }

  // Re-point the synchronous re-attach observer when YouTube swaps the player element.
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
      hostEl.style.cssText = `position:absolute;inset:0;pointer-events:none;z-index:${opts.zIndex};`
      const sr = hostEl.attachShadow({ mode: 'open' })
      styleEl = document.createElement('style')
      styleEl.textContent = readMainShadowCss()
      sr.appendChild(styleEl)
      const inner = document.createElement('div')
      sr.appendChild(inner)
      mountEl.value = inner
    }
    // 5.1 review finding #6: if the host was created before WXT injected the
    // say-again-ui <style> (readMainShadowCss returned ''), re-copy the CSS the first
    // frame it's available so the teleported content is never left unstyled. Mirrors
    // use-control-bar-host's retry guard.
    if (styleEl && !styleEl.textContent) styleEl.textContent = readMainShadowCss()
    attach(player)
    observe(player)
  }

  // Idempotent per-frame keep-alive (mirrors the strip host): covers first mount, a
  // player element swap, and SPA re-render. Consolidating the strip's + this loop is
  // tracked as tech-debt.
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
    observedPlayer = null
  })

  return { mountEl }
}
