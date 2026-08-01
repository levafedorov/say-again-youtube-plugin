import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import type { ContentScriptContext } from 'wxt/client'
import App from './App.vue'
import DashboardApp from './DashboardApp.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { YouTubeNativeNavigationSource } from '../../lib/adapters/youtube-navigation-source'
import { createNavigationTrigger } from '../../lib/navigation/navigation-trigger'
import type { NavTriggerSource } from '../../lib/navigation/navigation-trigger'
import { whenYouTubeSettled } from '../../lib/youtube/youtube-settled'
import { IS_DEV } from '../../lib/config'

const watchPattern = new MatchPattern('*://*.youtube.com/watch*')

// Story 9.2 (DD-19): the mount is routed by SURFACE, not just on/off:
//   'watch'     → the full watch app (capture, strip, panel, notices) on /watch
//   'dashboard' → the thin dashboard app (right-edge tab + cards deck) on other
//                 www.youtube.com pages — home feed, search, channels, feeds
//   null        → nothing: the pages listed in NO_SURFACE_SEGMENTS below (Shorts,
//                 embeds, /live, and the popped-out live chat), and non-www
//                 subdomains (YouTube Music, Studio, accounts)
type Surface = 'watch' | 'dashboard' | null

// Pages that get NO surface, named by their FIRST PATH SEGMENT and compared for
// whole-segment equality — never by prefix. That distinction is the whole point of
// this shape: the previous form was a regex, `^/(shorts|embed|live)(/|$)`, whose
// hand-written boundary let `/live_chat` through — the popped-out live-chat window,
// which then got a full dashboard surface (a 300 px deck over a window that is
// nothing but a narrow column of chat), while the comment above claimed it got
// nothing (DW-76). A set of exact segments cannot make that mistake again: a new
// YouTube path that merely STARTS with one of these words is a different segment and
// has to be added here deliberately.
//
// Note this only ever sees TOP-LEVEL documents: the content script does not declare
// `allFrames`, so the live-chat <iframe> embedded in a watch page never runs it. What
// reaches us is the chat POPPED OUT into its own window — `/live_chat` for a live
// stream, `/live_chat_replay` for an archived one — each its own tab.
const NO_SURFACE_SEGMENTS = new Set(['shorts', 'embed', 'live', 'live_chat', 'live_chat_replay'])

function surfaceFor(url: string): Surface {
  if (watchPattern.includes(url)) return 'watch'
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.hostname !== 'www.youtube.com') return null
  // pathname always starts with '/', so [1] is the first segment ('' for the home
  // feed). Query and hash are not part of pathname, so `/live_chat?v=…` matches.
  if (NO_SURFACE_SEGMENTS.has(parsed.pathname.split('/')[1] ?? '')) return null
  return 'dashboard'
}

// The `?v=` video id of a watch URL ('' if absent/unparseable). Used to tell a real
// video change from YouTube's hydration URL churn on the SAME video (DD-20).
function watchVideoId(url: string): string {
  try {
    return new URL(url).searchParams.get('v') ?? ''
  } catch {
    return ''
  }
}

type ShadowUi = Awaited<ReturnType<typeof createShadowRootUi>>

let activeUi: ShadowUi | undefined
// Monotonic counter that identifies the latest mount/remove request. Every
// mountUi and removeUi call bumps it; an in-flight mountUi compares its captured
// value after the await and bails if a newer request has superseded it.
let mountSeq = 0
// The surface currently mounted (set once a mount commits, cleared by removeUi).
// Lets the locationchange handler keep a mounted dashboard in place across no-video
// navigations instead of tearing it down and blinking the tab (DD-20).
let mountedSurface: 'watch' | 'dashboard' | null = null
// The `?v=` of the currently-mounted watch app ('' when not on a watch page). Lets the
// locationchange handler tell a real video change from YouTube's same-video hydration
// URL churn, and skip the rebuild for the latter (DD-20).
let mountedVideoId = ''

// One shared adapter for the whole entrypoint — used for the readiness signal
// (DD-20) and the injected selectable-caption CSS.
const adapter = new YouTubePlayerAdapter()

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  main(ctx) {
    injectSubtitleStyles(ctx)

    // Every navigation is a full teardown + fresh mount of the surface's app (the
    // load-bearing per-video re-mount design — stores re-hydrate, video context
    // re-reads). WHICH navigations get here is decided by the trigger below (DD-22);
    // this handler only decides what to do about one.
    const onNavigate = (url: string, source: NavTriggerSource) => {
      if (IS_DEV) console.debug(`[SayAgain] navigation via ${source}:`, url)
      const surface = surfaceFor(url)
      // Dashboard→dashboard navigation (home → search → a channel): leave the
      // mounted dashboard app in place so its right-edge tab doesn't blink off and
      // back on with every step. Safe because the dashboard app reads nothing from
      // the URL — its state is storage-driven (DD-19/DD-20).
      if (surface === 'dashboard' && mountedSurface === 'dashboard' && activeUi) return
      // Watch→SAME watch: while hydrating a watch page YouTube churns the URL several
      // times WITHOUT changing the video (drops ?t=, adds tracking params like &pp=).
      // Rebuilding the whole app on each churn tears down and reopens every surface —
      // most re-anchor invisibly, but the auto-opened deck replica (DD-17) visibly
      // flickers out/in/out. Skip the rebuild when the `?v=` is unchanged; only a
      // genuinely DIFFERENT video needs the load-bearing per-video remount (DD-19).
      // YouTube fires no native event for churn, so on the primary path this never
      // triggers — it is what keeps the watchdog path churn-safe (DD-22).
      if (
        surface === 'watch' &&
        mountedSurface === 'watch' &&
        activeUi &&
        watchVideoId(url) === mountedVideoId
      )
        return
      // Past the guards this navigation really does change what is mounted. Reaching
      // here through the watchdog means the native event failed to arrive for a REAL
      // navigation — the one symptom of YouTube having moved, worth a single line in
      // any build so a user's console screenshot tells us which path is live (DD-22).
      // Requiring something to be mounted keeps cold load out of it: until the first
      // mount commits the guards above have nothing to compare against, so hydration
      // churn would otherwise read as a missed navigation and warn about nothing.
      if (source === 'fallback' && mountedSurface !== null) warnWatchdogOnce()
      if (surface) mountUi(ctx, surface)
      else removeUi()
    }

    // Primary: YouTube's own `yt-navigate-finish` — once per real navigation, silent
    // on same-video churn. Watchdog: WXT's location watcher (a 1 s poll of
    // location.href; registering the listener is what starts it), permanently armed
    // so navigation still works if the event ever disappears (DD-22).
    const trigger = createNavigationTrigger({ onNavigate })
    const unsubscribeNative = new YouTubeNativeNavigationSource().subscribe(trigger.native)
    ctx.onInvalidated(() => {
      unsubscribeNative()
      trigger.dispose()
    })
    ctx.addEventListener(window, 'wxt:locationchange', ({ newUrl }) => trigger.poll(newUrl.href))

    // The first mount is not driven by either source: on a cold load YouTube fires
    // yt-navigate-finish before a document_idle script can subscribe, and there is no
    // URL change to poll. It has always been unconditional, and stays so.
    const surface = surfaceFor(window.location.href)
    if (surface) mountUi(ctx, surface)
  },
})

async function mountUi(ctx: ContentScriptContext, surface: 'watch' | 'dashboard') {
  // Tear down any previous instance so SPA navigation doesn't stack overlays.
  removeUi()
  const seq = ++mountSeq
  try {
    // Single mount-readiness boundary (DD-20): wait until YouTube's own UI for this
    // surface is on screen (watch → player root; dashboard → rendered masthead), with
    // a readyState fallback and a hard timeout so the UI always appears. Every surface
    // inherits the wait here — no component needs its own "is YouTube ready?" gate.
    await whenYouTubeSettled(surface, adapter)
    // A nav storm may have superseded us while we waited; bail before building a
    // shadow host we'd only discard (the post-mount guard below is the backstop).
    if (seq !== mountSeq || ctx.isInvalid) return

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
    mountedSurface = surface
    mountedVideoId = surface === 'watch' ? watchVideoId(window.location.href) : ''
    ui.mount()
  } catch (err) {
    console.error('[SayAgain] failed to mount UI', err)
  }
}

// Once per document: repeating it on every navigation would bury the page's own
// console without adding information.
let watchdogWarned = false
function warnWatchdogOnce() {
  if (watchdogWarned) return
  watchdogWarned = true
  console.warn(
    '[SayAgain] YouTube did not announce this navigation (yt-navigate-finish); ' +
      'falling back to URL polling — surfaces may appear a couple of seconds late (DD-22)',
  )
}

function removeUi() {
  mountSeq++
  activeUi?.remove()
  activeUi = undefined
  mountedSurface = null
  mountedVideoId = ''
}

function injectSubtitleStyles(ctx: ContentScriptContext) {
  if (document.getElementById('say-again-subtitle-styles')) return
  const style = document.createElement('style')
  style.id = 'say-again-subtitle-styles'
  style.textContent = adapter.getSubtitleSelectableCss()
  document.head.appendChild(style)
  // Remove the host-page style when the content-script context is invalidated
  // (extension reload/update) so it doesn't linger until a full page refresh.
  ctx.onInvalidated(() => style.remove())
}
