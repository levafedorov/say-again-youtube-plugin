import { ref, onScopeDispose, type Ref } from 'vue'
import type { YouTubePlayerAdapter } from '../adapters/youtube-player-adapter'

// Reusable control-bar injection harness (Story 5.2). Generalizes the pattern that
// used to live inline in RollingSubtitles.vue (readMainShadowCss + ensureCtrlButtonHost
// + attachCtrlButtonHost + observeControls): it owns ONE shadow-root host that a Vue
// component Teleports its control into, keeps that host inserted into YouTube's player
// chrome across re-renders, and moves it responsively between the wide (right-controls
// cluster) and narrow (top-left player corner) placements.
//
// It is deliberately control-agnostic — the Cards button uses it here, and the
// subtitle "back to now" pill + the Epic 7 whole-line pill can adopt it too (DD-16),
// so every plugin control shares one injection point and one responsive rule.

// Below this player width YouTube's control row gets cramped, so the redesign floats
// the plugin controls to the player's top-left corner instead of the right cluster
// (minimal-design-mockup-responsive.html `.pluginFloat`). Read from the player rect.
const NARROW_MAX_PX = 520
// Above the video, under YouTube's own menus (settings/quality ~2300) — same band the
// strip lives in. Only used in the narrow (absolute, over-video) placement.
const NARROW_HOST_Z = 30

type Placement = 'wide' | 'narrow'

/**
 * Mount a control into YouTube's player chrome. Returns `mountEl` — Teleport the
 * control's markup into it (`<Teleport :to="mountEl" v-if="mountEl">`). The host's
 * shadow carries a copy of the main shadow-root CSS so the Teleported control keeps
 * its CSS-module styles (same mechanism the strip host uses).
 */
export function useControlBarHost(
  adapter: YouTubePlayerAdapter,
  opts: {
    // Which player corner to float into on a NARROW player (≤520px). Two control-bar
    // hosts on the same player must pick DIFFERENT corners or they stack on top of each
    // other (the Cards button + the subtitle pill). Default 'left'.
    narrowCorner?: 'left' | 'right'
    // Value stamped on the host's `data-sayagain-ctrl-host` attribute so the two hosts
    // are individually addressable (e.g. 'cards' vs 'pill') — used by e2e and handy for
    // debugging which host is which in the DOM. Default '' (presence-only).
    label?: string
  } = {},
): { mountEl: Ref<HTMLElement | null>; placement: Ref<Placement> } {
  const narrowCorner = opts.narrowCorner ?? 'left'
  const label = opts.label ?? ''
  const mountEl = ref<HTMLElement | null>(null)
  // Reactive placement so the Teleported control can flip position-dependent chrome
  // (e.g. a hover label goes ABOVE the button in the bottom control bar but BELOW it
  // in the top-left narrow corner — DD-15). Defaults 'wide' until the first measure.
  const placementRef = ref<Placement>('wide')
  let hostEl: HTMLDivElement | null = null
  let styleEl: HTMLStyleElement | null = null
  let placement: Placement | null = null

  let raf = 0
  let reattachObs: MutationObserver | null = null
  let observedParent: Element | null = null
  let ro: ResizeObserver | null = null
  let observedPlayer: Element | null = null

  // The compiled component CSS lives in our main shadow root (WXT injects it there).
  // The control is Teleported OUT of that shadow into this host, so copy the same CSS
  // into the host's shadow to keep it styled — self-served from the live DOM.
  function readMainShadowCss(): string {
    const root = document.querySelector('say-again-ui')?.shadowRoot
    if (!root) return ''
    return Array.from(root.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n')
  }

  function createHost(): void {
    hostEl = document.createElement('div')
    hostEl.setAttribute('data-sayagain-ctrl-host', label)
    const sr = hostEl.attachShadow({ mode: 'open' })
    styleEl = document.createElement('style')
    styleEl.textContent = readMainShadowCss()
    sr.appendChild(styleEl)
    const inner = document.createElement('div')
    inner.style.cssText = 'display:inline-flex;align-items:center;'
    sr.appendChild(inner)
    mountEl.value = inner
  }

  function applyHostStyle(next: Placement): void {
    if (!hostEl) return
    if (next === 'wide') {
      // A flex item in the control row; full row height so align-items centres it.
      // pointer-events:auto — this IS an interactive control (unlike the strip host).
      hostEl.style.cssText = 'display:inline-flex;align-items:center;height:100%;pointer-events:auto;'
    } else {
      // Floated to a top corner of the player (the player is position:relative). Two
      // hosts pick opposite corners so they never overlap on a narrow player.
      const side = narrowCorner === 'right' ? 'right:10px' : 'left:10px'
      hostEl.style.cssText =
        `position:absolute;top:10px;${side};z-index:${NARROW_HOST_Z};` +
        'display:inline-flex;align-items:center;pointer-events:auto;'
    }
  }

  function targetParent(next: Placement): Element | null {
    // Wide → the right-controls cluster (sibling of the native buttons). Narrow → the
    // player root itself, positioned absolutely in its top-left corner.
    return next === 'wide' ? adapter.getControlBarAnchor() : adapter.getPlayerRoot()
  }

  // Insert / re-insert only when detached (first mount or a YouTube wipe) so we don't
  // fight YouTube over sibling order every mutation. Wide → FIRST child of the cluster
  // (left of the native buttons); narrow → appended into the player.
  function attach(parent: Element, next: Placement): void {
    if (!hostEl || hostEl.parentElement === parent) return
    if (next === 'wide') parent.prepend(hostEl)
    else parent.appendChild(hostEl)
  }

  // Synchronous re-attach: watch the current parent's direct children and re-insert the
  // instant YouTube removes our host (no flash). Re-pointed when the parent changes.
  function observeParent(parent: Element, next: Placement): void {
    if (observedParent === parent) return
    observedParent = parent
    reattachObs?.disconnect()
    reattachObs = new MutationObserver(() => {
      if (hostEl && hostEl.parentElement !== parent) attach(parent, next)
    })
    reattachObs.observe(parent, { childList: true })
  }

  // Re-evaluate placement whenever the player resizes (window / theater / fullscreen /
  // video swap crossing the 520px threshold).
  function observePlayer(player: Element): void {
    if (observedPlayer === player) return
    observedPlayer = player
    ro?.disconnect()
    ro = new ResizeObserver(() => ensure())
    ro.observe(player)
  }

  function ensure(): void {
    const player = adapter.getPlayerRoot()
    if (!player) return
    if (!hostEl) createHost()
    // If the CSS copy landed empty (styles not yet injected at creation), refresh it.
    if (styleEl && !styleEl.textContent) styleEl.textContent = readMainShadowCss()

    const width = player.getBoundingClientRect().width
    if (width <= 0) return
    const next: Placement = width <= NARROW_MAX_PX ? 'narrow' : 'wide'

    const parent = targetParent(next)
    // Wide but the control bar isn't ready yet — try again next frame (it appears
    // shortly); don't fall back, so the button never flickers into the wrong spot.
    if (!parent) return

    if (next !== placement) {
      placement = next
      placementRef.value = next
      applyHostStyle(next)
      // Force a re-parent into the new placement's container.
      hostEl?.remove()
      observedParent = null
    }
    attach(parent, next)
    observeParent(parent, next)
    observePlayer(player)
  }

  function loop(): void {
    ensure()
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)

  onScopeDispose(() => {
    cancelAnimationFrame(raf)
    reattachObs?.disconnect()
    ro?.disconnect()
    hostEl?.remove()
    hostEl = null
    styleEl = null
    mountEl.value = null
  })

  return { mountEl, placement: placementRef }
}
