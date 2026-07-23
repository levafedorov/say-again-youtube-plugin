import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import type { ContentScriptContext } from 'wxt/client'
import App from './App.vue'
import DashboardApp from './DashboardApp.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'

const watchPattern = new MatchPattern('*://*.youtube.com/watch*')

// Story 9.2 (DD-19): the mount is routed by SURFACE, not just on/off:
//   'watch'     → the full watch app (capture, strip, panel, notices) on /watch
//   'dashboard' → the thin dashboard app (right-edge tab + cards deck) on other
//                 www.youtube.com pages — home feed, search, channels, feeds
//   null        → nothing: Shorts/embeds/live-chat frames (their own player UX)
//                 and non-www subdomains (YouTube Music, Studio, accounts)
type Surface = 'watch' | 'dashboard' | null

function surfaceFor(url: string): Surface {
  if (watchPattern.includes(url)) return 'watch'
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.hostname !== 'www.youtube.com') return null
  if (/^\/(shorts|embed|live)(\/|$)/.test(parsed.pathname)) return null
  return 'dashboard'
}

type ShadowUi = Awaited<ReturnType<typeof createShadowRootUi>>

let activeUi: ShadowUi | undefined
// Monotonic counter that identifies the latest mount/remove request. Every
// mountUi and removeUi call bumps it; an in-flight mountUi compares its captured
// value after the await and bails if a newer request has superseded it.
let mountSeq = 0

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  main(ctx) {
    injectSubtitleStyles(ctx)

    // Registering a 'wxt:locationchange' listener starts WXT's location watcher,
    // so no explicit watcher call is needed. Every navigation is a full
    // teardown + fresh mount of the surface's app (the load-bearing per-video
    // re-mount design — stores re-hydrate, video context re-reads).
    ctx.addEventListener(window, 'wxt:locationchange', ({ newUrl }) => {
      const surface = surfaceFor(newUrl.href)
      if (surface) mountUi(ctx, surface)
      else removeUi()
    })

    const surface = surfaceFor(window.location.href)
    if (surface) mountUi(ctx, surface)
  },
})

async function mountUi(ctx: ContentScriptContext, surface: 'watch' | 'dashboard') {
  // Tear down any previous instance so SPA navigation doesn't stack overlays.
  removeUi()
  const seq = ++mountSeq
  try {
    const ui = await createShadowRootUi(ctx, {
      // One shared host name for both surfaces — e2e helpers and onOutsideClick
      // key on <say-again-ui>.
      name: 'say-again-ui',
      position: 'overlay',
      zIndex: 9997,
      onMount(container) {
        const pinia = createPinia()
        const app = createApp(surface === 'watch' ? App : DashboardApp)
        app.use(pinia)
        app.mount(container)
        return app
      },
      onRemove(app) {
        app?.unmount()
      },
    })

    // While we were awaiting, a newer mount/remove may have superseded this call,
    // the extension context may have been invalidated, or SPA navigation may have
    // changed the surface. In any of those cases, discard this UI so we don't
    // leak an orphaned shadow host or mount the wrong app on the page.
    if (seq !== mountSeq || ctx.isInvalid || surfaceFor(window.location.href) !== surface) {
      ui.remove()
      return
    }

    activeUi = ui
    ui.mount()
  } catch (err) {
    console.error('[SayAgain] failed to mount UI', err)
  }
}

function removeUi() {
  mountSeq++
  activeUi?.remove()
  activeUi = undefined
}

function injectSubtitleStyles(ctx: ContentScriptContext) {
  if (document.getElementById('say-again-subtitle-styles')) return
  const style = document.createElement('style')
  style.id = 'say-again-subtitle-styles'
  style.textContent = new YouTubePlayerAdapter().getSubtitleSelectableCss()
  document.head.appendChild(style)
  // Remove the host-page style when the content-script context is invalidated
  // (extension reload/update) so it doesn't linger until a full page refresh.
  ctx.onInvalidated(() => style.remove())
}
