import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import type { ContentScriptContext } from 'wxt/client'
import App from './App.vue'
import DashboardApp from './DashboardApp.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { YouTubeNativeNavigationSource } from '../../lib/adapters/youtube-navigation-source'
import { createNavigationTrigger } from '../../lib/navigation/navigation-trigger'
import { cancelCurrentLanding } from '../../lib/navigation/land-on-moment'
import type { NavTriggerSource } from '../../lib/navigation/navigation-trigger'
import { whenYouTubeSettled } from '../../lib/youtube/youtube-settled'
import { IS_DEV } from '../../lib/config'
// WHICH page gets WHICH surface is DD-19's rule and lives in its own plain-TS module
// (`lib/youtube/surface-router.ts`) — see there for the routing table and for why it
// is not inlined here. WHETHER anything is shown at all is DD-31's on/off flag, and the
// two are combined by one predicate (`lib/toolbar/enabled-gate.ts`). This entrypoint
// only ACTS on the answer: mount, keep, tear down.
import type { Surface } from '../../lib/youtube/surface-router'
import { targetSurface } from '../../lib/toolbar/enabled-gate'
import * as enabledRepo from '../../lib/storage/extension-enabled-repository'
import { EXTENSION_ENABLED_DEFAULT } from '../../lib/storage/extension-enabled'
import { setAnalyticsSurface, track, trackError } from '../../lib/analytics/track'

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

// Is SayAgain switched on at the toolbar (DD-31)? `null` means NOT KNOWN YET — the
// storage read is asynchronous, and until it answers nothing is mounted. That is the
// point of the third state: a tab opened while SayAgain is off must not flash its UI
// and then take it away, and the read is shorter than the readiness wait (DD-20) that
// would follow it anyway. Never written by anything but `applyEnabled` below.
let enabledFlag: boolean | null = null

// What should be present in this page right now. The single question asked by all
// three places that used to ask `surfaceFor` directly — the navigation handler, the
// first mount, and mountUi's post-await guard — so a flip landing mid-mount is judged
// by the same predicate that authorised the mount.
function currentTarget(url: string): Surface {
  return enabledFlag === null ? null : targetSurface(url, enabledFlag)
}

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  main(ctx) {
    // ONE cleanup for the page-level stylesheet, registered once for the life of the
    // document — never inside the inject helper, which now runs again on every flip
    // back on and would add another closure to the invalidation list each time.
    // Removes the style when the content-script context dies (extension reload or
    // update) so it doesn't linger until a full page refresh.
    ctx.onInvalidated(removeSubtitleStyles)

    // Every navigation is a full teardown + fresh mount of the surface's app (the
    // load-bearing per-video re-mount design — stores re-hydrate, video context
    // re-reads). WHICH navigations get here is decided by the trigger below (DD-22);
    // this handler only decides what to do about one.
    const onNavigate = (url: string, source: NavTriggerSource) => {
      if (IS_DEV) console.debug(`[SayAgain] navigation via ${source}:`, url)
      // `foreign_mutation` (SRS §4.19), sampled at the routed navigation and nowhere
      // else. DD-32 chose this checkpoint deliberately over a MutationObserver or a
      // poll: an analytics signal does not need to be instantaneous, and the routed
      // navigation is a moment that already exists on this path. Sampled BEFORE the
      // no-op guards below, because a same-video churn is still a moment at which the
      // question "is our stylesheet still there?" has a real answer.
      sampleSubtitleStylesheet()
      const surface = currentTarget(url)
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

    // Note what is NOT here: nothing above is torn down when SayAgain is switched off.
    // The trigger, the watchdog poll and the native listener stay subscribed, cost one
    // interval that already exists, and keep routing every navigation — to nothing.
    // That is what makes AC-98's current-url clause fall out rather than be
    // engineered: a user who
    // switches SayAgain off on a watch page, browses the home feed, a search and three
    // channels, and switches it back on gets the surface the page they are ON
    // deserves, because the gate re-reads the address at that instant (DD-31).

    // Everything visible is a projection of the one stored flag, and the watch is the
    // ONE way this page learns about it — no message from the worker, no second path
    // that could disagree with this one (DD-31).
    const unwatchEnabled = enabledRepo.watch((enabled) => applyEnabled(ctx, enabled))
    ctx.onInvalidated(unwatchEnabled)

    // The first mount is not driven by either navigation source: on a cold load
    // YouTube fires yt-navigate-finish before a document_idle script can subscribe,
    // and there is no URL change to poll. It used to be unconditional; now it waits
    // for the flag, which is the only thing this change delays it by.
    //
    // A read that FAILS resolves to the default (on): a storage blip must not look
    // like an uninstall. The `enabledFlag === null` check is what keeps a slow read
    // from overruling a click that landed while it was in flight — the watch above
    // may already have delivered the newer value, and a stale `true` arriving
    // afterwards would mount the UI in a tab the user has just switched off.
    enabledRepo
      .getEnabled()
      .catch((err) => {
        console.warn('[SayAgain] could not read the on/off flag; assuming on', err)
        // SRS §4.19 (`error_occurred`). The page is about to mount on an ASSUMPTION rather than on the
        // stored answer, so a user who switched SayAgain off may see it appear anyway.
        // The worker raises the same code for its own read (`background.ts`); the two
        // are different contexts and different reads, and the per-code budget in
        // `trackError` is per context, so neither drowns the other.
        trackError('enabled_flag_read_failed')
        return EXTENSION_ENABLED_DEFAULT
      })
      .then((enabled) => {
        if (enabledFlag === null) applyEnabled(ctx, enabled)
      })
  },
})

// The one place the flag is acted on: it decides what is mounted AND whether the
// page-level stylesheet is in the document. Runs on the first read and on every
// change afterwards (WXT's watch does not fire when a write leaves the value
// unchanged, so this is never a redundant remount).
function applyEnabled(ctx: ContentScriptContext, enabled: boolean) {
  if (ctx.isInvalid) return
  enabledFlag = enabled
  if (!enabled) {
    // Off. The shadow-root UI goes with `activeUi.remove()`, and because
    // cssInjectionMode is 'ui' the compiled component CSS lives inside that shadow
    // root and goes with it. Everything the APP injected into the host page is
    // restored by its own teardown — RollingSubtitles' onBeforeUnmount removes both
    // page-level <style> elements it owns, which is what gives YouTube's own captions
    // straight back. The selectable-caption sheet is the one thing that outlives the
    // app, so the gate owns it — AC-98 requires that no SayAgain stylesheet is left in
    // the page while it is off, not merely that the UI is gone.
    removeUi()
    removeSubtitleStyles()
    // The one thing of ours that is NOT owned by the app and NOT in the DOM: a deck
    // jump arms a landing watcher that deliberately outlives the app so it can sit out
    // a pre-roll ad (DD-23), polling for up to five minutes. Left armed, it would seek
    // the video to the saved moment and pause it MINUTES after the user switched
    // SayAgain off — the extension moving the playhead while it is switched off.
    //
    // Asked of the landing module itself, NOT of the adapter above: that instance is
    // this entrypoint's, used for the readiness signal and the CSS, and it has never
    // navigated anywhere. The jump was made by App.vue's own instance, so a cancel
    // routed through this one would retire nothing while every test still passed.
    cancelCurrentLanding()
    return
  }
  // On. Styles first, so the strip's text is already selectable by the time the app
  // paints. Then whatever the CURRENT address deserves — not what was mounted before.
  injectSubtitleStyles()
  const surface = currentTarget(window.location.href)
  if (surface) mountUi(ctx, surface)
  else removeUi()
}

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

    // While we were awaiting, a newer mount/remove may have superseded this call, the
    // extension context may have been invalidated, SPA navigation may have changed the
    // surface, or SayAgain may have been switched off at the toolbar. In any of those
    // cases, discard this UI so we don't leak an orphaned shadow host or mount the
    // wrong app — or any app — on the page.
    if (seq !== mountSeq || ctx.isInvalid || currentTarget(window.location.href) !== surface) {
      ui.remove()
      return
    }

    activeUi = ui
    mountedSurface = surface
    mountedVideoId = surface === 'watch' ? watchVideoId(window.location.href) : ''
    // SRS §4.19 (`session_started`) — the ONE thing this context does about sessions,
    // and it is a declaration, not an event. Every analytics message from this content script then
    // carries the surface, and the WORKER decides whether the 30-minute window has
    // lapsed (DD-32). Reimplementing the window here would produce one session per
    // video, which is the exact number the criterion forbids.
    //
    // Set before `ui.mount()` deliberately: `onMount` runs the Vue app inside that
    // call, so anything the app raises on its very first tick already carries the
    // surface. Both containers are covered from this one place — declaring it a second
    // time inside each app would be a second definition site for the same fact.
    setAnalyticsSurface(surface)
    ui.mount()
  } catch (err) {
    console.error('[SayAgain] failed to mount UI', err)
    // SRS §4.19 (`error_occurred`). Nothing of SayAgain is on the page at all — no strip, no popup, no deck
    // — and the person has no way to tell that from "the extension is off". This is
    // also the shape a YouTube layout change takes (`whenYouTubeSettled` never
    // resolving, the shadow host failing to build), so it is one of the canaries.
    trackError('ui_mount_failed')
  }
}

// Once per document, exactly like the console warning above and for the same reason:
// a rival extension that strips our stylesheet strips it on every page, and one
// occurrence carries everything the count can carry.
let stylesheetConflictReported = false

/**
 * SRS §4.19 — `subtitle_conflict_detected` / `foreign_mutation`.
 *
 * DD-31 made the stylesheet's presence a pure function of the on/off flag: while the
 * flag reads on, `applyEnabled` has injected it and only `applyEnabled` removes it. So
 * "the flag is on and the element is absent" cannot be us — something outside the
 * extension took it. That is the fingerprint of a rival extension, which is what the
 * cancelled `sniffer-spa-nav` batch turned out to be.
 *
 * Narrow on purpose. `enabledFlag === null` (the read has not answered yet) is NOT a
 * conflict — nothing has been injected, so nothing can have been removed. And the
 * strip-host half of this signal is deliberately NOT built: YouTube tears that subtree
 * down on every ad and every navigation, so it would fire constantly and mean nothing
 * (DD-32, `considerations.md` T-67).
 */
function sampleSubtitleStylesheet() {
  if (stylesheetConflictReported) return
  if (enabledFlag !== true) return
  if (document.getElementById(SUBTITLE_STYLE_ID)) return
  stylesheetConflictReported = true
  track('subtitle_conflict_detected', { kind: 'foreign_mutation' })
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
  // SRS §4.19 (`error_occurred`) — the canary for YouTube moving under us (DD-22, DD-32). On the SAME
  // once-per-document latch as the warning, and for the same reason: the console line
  // only ever reaches us if a user happens to screenshot their own console, which is
  // the detection hole this event closes.
  trackError('navigation_watchdog_fired')
}

function removeUi() {
  mountSeq++
  activeUi?.remove()
  activeUi = undefined
  mountedSurface = null
  mountedVideoId = ''
}

// The ONE thing SayAgain puts in the host page that outlives the Vue app, so the
// on/off gate owns it: injected while the flag is on, removed while it is off, by id
// and idempotently. It follows the FLAG, not the surface — today it is injected on
// every youtube.com page whatever surface is mounted (or none), and that stays true
// while SayAgain is on; scoping it to the mounted surface would change behaviour on
// pages this item was never asked about (/shorts, /embed) — DD-31.
const SUBTITLE_STYLE_ID = 'say-again-subtitle-styles'

function injectSubtitleStyles() {
  if (document.getElementById(SUBTITLE_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = SUBTITLE_STYLE_ID
  style.textContent = adapter.getSubtitleSelectableCss()
  document.head.appendChild(style)
}

function removeSubtitleStyles() {
  document.getElementById(SUBTITLE_STYLE_ID)?.remove()
}
