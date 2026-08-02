import type { VideoPlayerAdapter, VideoInfo } from './video-player-adapter'
import { landOnMoment } from '../navigation/land-on-moment'

// This adapter is the ONLY module that knows YouTube's caption/player markup.
// Every other module reaches this DOM through the VideoPlayerAdapter interface,
// so a YouTube class rename is contained to this file.
const PLAYER_SELECTORS = ['#movie_player', '.html5-video-player'] as const
const CAPTION_SEGMENT_CLASS = 'ytp-caption-segment'
const CAPTION_SEGMENT_SELECTOR = `.${CAPTION_SEGMENT_CLASS}`
const CAPTION_CONTAINER_SELECTOR = '.ytp-caption-window-container'
// The right-hand cluster of the bottom control bar (subtitles / settings /
// fullscreen buttons live in here). It's a flex row that survives across YouTube's
// control layouts, so it's the stable anchor for injecting our own control-bar button.
const RIGHT_CONTROLS_SELECTOR = '.ytp-right-controls'
// YouTube flags an in-progress ad by adding one of these classes to the player
// root (#movie_player). `ad-showing` covers the whole ad slot; `ad-interrupting`
// is the brief transition frame. Either means the on-screen video is the ad's.
const AD_PLAYER_CLASSES = ['ad-showing', 'ad-interrupting'] as const
// The corner mini-player is a distinct <ytd-miniplayer> element; YouTube marks it
// active via the `active` attribute while the player is pinned to the corner.
const MINIPLAYER_ACTIVE_SELECTOR = 'ytd-miniplayer[active]'
// Live streams carry a live badge in the control bar; YouTube also stamps the
// player root with `ytp-live`. Either presence marks the current stream as live.
const LIVE_PLAYER_CLASS = 'ytp-live'
const LIVE_BADGE_SELECTOR = '.ytp-live-badge'
// YouTube's caption on/off toggle in the bottom control bar. It carries the user's
// caption intent as `aria-pressed` ("true" = captions on). Reading it lets our strip
// honor a manual "turn subtitles off" via the native button instead of ignoring it.
const SUBTITLES_BUTTON_SELECTOR = '.ytp-subtitles-button'
// YouTube's top chrome (the search/logo/avatar bar). It is the first stable, always-
// present piece of a no-video page and the readiness signal for the dashboard mount
// (DD-20): present AND populated means YouTube has hydrated its own UI, so we can
// paint the dashboard tab without it flashing in first. A bare server-rendered stub
// has the element but no children, so we require child elements to tell them apart.
const MASTHEAD_SELECTORS = ['ytd-masthead', '#masthead-container'] as const
// YouTube's root Polymer element. It owns the router: it handles a `yt-navigate`
// event carrying a navigation endpoint, which is how its own links navigate without
// reloading the page. Dispatching one is how a cross-video deck jump stays in-page
// (DD-23) — we do not fabricate history state, we ask YouTube to navigate.
const YT_APP_SELECTOR = 'ytd-app'

/**
 * The navigation endpoint shape YouTube's router expects for a watch page — the same
 * object its own thumbnails carry. Deliberately WITHOUT `startTimeSeconds`: YouTube
 * does not honor it on an in-page navigation (verified live 2026-07-25 — the address
 * bar gets `&t=`, the video still starts at 0), so carrying it would only advertise a
 * guarantee that does not exist.
 *
 * Exported for unit tests — building this wrong fails silently as a no-op navigation.
 */
export function watchNavigationEndpoint(videoId: string, url: string) {
  const path = url.startsWith('http') ? new URL(url).pathname + new URL(url).search : url
  return {
    commandMetadata: {
      webCommandMetadata: { url: path, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 },
    },
    watchEndpoint: { videoId },
  }
}

// Resolve the element to query from: the element itself, or a text node's parent.
function elementFor(node: Node | null): Element | null {
  if (!node) return null
  if (node.nodeType === Node.TEXT_NODE) return node.parentElement
  return node instanceof Element ? node : null
}

const HIDE_CAPTIONS_STYLE_ID = 'sayagain-hide-native-captions'
const HIDE_SKIP_AHEAD_STYLE_ID = 'sayagain-hide-skip-ahead'
// YouTube's over-video ephemeral pills that overlap our strip area, hidden together
// while our strip is showing:
//   • `.ytp-suggested-action`      — the bottom-right white badge with a ▷▷ icon
//     labelled "Skip ahead" / "Posunout dopředu" (and other suggested actions).
//   • `.ytp-timely-actions-content` — the "timely actions" content container YouTube
//     MOUNTS and UNMOUNTS into the player on its own schedule (confirmed live in the
//     DOM). Because it's added/removed as a whole node rather than toggled, a hide
//     tied to a specific existing element misses it; a class rule catches every
//     instance the moment YouTube mounts one.
// Both are descendants of #movie_player. A single class rule covers current AND
// future-mounted instances of either.
const SUGGESTED_ACTION_SELECTOR = '.ytp-suggested-action, .ytp-timely-actions-content'

export class YouTubePlayerAdapter implements VideoPlayerAdapter {
  // Cancel handle for the landing watcher armed by the last cross-video deck jump
  // (DD-23), or null when nothing is pending. The watcher polls the DOM every 50ms for
  // up to five minutes, so it MUST be owned by something: dropping the handle would
  // leave one live poll per deck jump, all racing to place a position.
  private cancelLanding: (() => void) | null = null

  // Single seam for the underlying <video>; null when the player isn't rendered.
  // The 'video' tag-name overload already types this as HTMLVideoElement | null,
  // so no cast is needed.
  private getVideo(): HTMLVideoElement | null {
    return document.querySelector('video')
  }

  getCurrentTime(): number {
    return this.getVideo()?.currentTime ?? 0
  }

  getPlaybackRate(): number {
    return this.getVideo()?.playbackRate ?? 1
  }

  seekTo(timestamp: number): boolean {
    try {
      const v = this.getVideo()
      if (!v) return false
      v.currentTime = timestamp
      void v.play().catch(() => { /* seek already applied; play() may reject under autoplay policy */ })
      return true
    } catch {
      return false
    }
  }

  pause(): boolean {
    try {
      const v = this.getVideo()
      if (!v) return false
      v.pause()
      return true
    } catch {
      return false
    }
  }

  play(): boolean {
    try {
      const v = this.getVideo()
      if (!v) return false
      void v.play().catch(() => { /* autoplay policy may reject; same discipline as seekTo */ })
      return true
    } catch {
      return false
    }
  }

  isPaused(): boolean {
    // Absent player ⇒ true ("not playing"), so the hover composable never tries
    // to pause/resume a player that isn't there.
    const v = this.getVideo()
    return v ? v.paused : true
  }

  /**
   * Retire a landing armed by an earlier deck jump, if one is still pending.
   *
   * The landing watcher deliberately outlives the Vue app — it has to sit out a
   * pre-roll ad, so it polls for up to five minutes and survives the SPA remount the
   * jump itself causes (DD-23). Until the toolbar switch existed, the only thing that
   * ever retired it was the NEXT deck jump, which was enough: nothing else could end a
   * jump early. Switching SayAgain off (DD-31) is exactly that — the user has told us
   * to stop touching the page, and a watcher that then seeks the video and pauses it
   * would be the extension acting after it was switched off. So the gate cancels it.
   *
   * A no-op when nothing is pending, and safe to call any number of times.
   */
  cancelPendingLanding(): void {
    this.cancelLanding?.()
    this.cancelLanding = null
  }

  getCurrentVideoInfo(): VideoInfo {
    const id = new URL(location.href).searchParams.get('v') ?? ''
    const titleEl = document.querySelector('h1.ytd-video-primary-info-renderer yt-formatted-string')
    const videoTitle =
      titleEl?.textContent?.trim() ?? document.title.replace(' - YouTube', '').trim()
    return {
      platform: 'youtube',
      videoId: id,
      videoTitle,
      videoUrl: `https://www.youtube.com/watch?v=${id}`,
    }
  }

  navigateTo(url: string, timestamp: number): void {
    // Any landing still armed belongs to the PREVIOUS jump, and the moment a new
    // navigation is asked for it is stale — the user has changed their mind. Retire it
    // first, before anything else can return early, so that a same-video seek and a
    // failed in-page navigation drop it too. Otherwise the old watcher keeps polling
    // and, if the user ever returns to that video within the five-minute ceiling,
    // yanks them to a moment they abandoned (DD-23).
    this.cancelLanding?.()
    this.cancelLanding = null

    // Same video → seek in place.
    const currentId = new URL(location.href).searchParams.get('v') ?? ''
    const targetId = new URL(url).searchParams.get('v') ?? ''
    if (currentId && currentId === targetId) {
      this.seekTo(timestamp)
      return
    }
    const dest = new URL(url)
    if (timestamp > 0) dest.searchParams.set('t', String(Math.floor(timestamp)))

    // Different video: ask YouTube's own router to navigate in-page (DD-23) — but
    // only FROM a watch page, and deliberately so. There, the destination's timestamp
    // is delivered by the DD-17 replay opener, which already waits ads out before it
    // touches playback and has been shipped since Story 8.2.
    //
    // Off a watch page (the dashboard deck) there is no player and no replay opener,
    // so nothing would carry the timestamp: the reload is what makes `?t=` work, and
    // it works THROUGH ad breaks because YouTube itself applies it. Do NOT "improve"
    // this into an in-page navigation plus our own seek — measured live, a seek cannot
    // reliably tell the destination's media from an ad pod YouTube leaves unflagged,
    // and scrubbing into one fast-forwards the ad to its end, after which autoplay
    // carries the user off to an entirely different video (T-10, DD-23).
    // Which media is loaded RIGHT NOW, before we ask the router to move. The URL flips
    // synchronously but the player keeps playing the old video for a moment, so this is
    // what tells "the destination is loaded" from "we are still on the page we left".
    const mediaBefore = this.getVideo()?.currentSrc ?? ''

    if (this.getPlayerRoot() && this.requestInPageNavigation(targetId, dest.toString())) {
      // The router lands on the destination at 0 and the DD-17 opener only places the
      // position once the page has settled, so without this the user watches a second
      // of the opening and is then yanked forward. Hold the new video quiet and seek at
      // the first instant a seek can stick.
      if (timestamp > 0) this.landOnMoment(targetId, timestamp, mediaBefore)
      return
    }

    window.location.href = dest.toString()
  }

  /** Arrive AT the saved moment rather than at the start and then jump (DD-23). */
  private landOnMoment(videoId: string, timestamp: number, mediaBefore: string): void {
    // Keep the cancel handle: the watcher outlives this call by design (it waits ads
    // out), so the next navigation needs a way to retire it.
    this.cancelLanding = landOnMoment({
      target: timestamp,
      isAtDestination: () => this.getCurrentVideoId() === videoId,
      isAdPlaying: () => this.isAdPlaying(),
      media: () => {
        const video = this.getVideo()
        if (!video) return null
        // The URL is not proof the player has moved: YouTube's router changes it
        // synchronously and swaps the media a beat later. Seeking in that window scrubs
        // the video the user just LEFT (observed live: a seek landing on the previous
        // video's timeline). `currentSrc` is per-media, so a value that still matches
        // the one captured before navigating means the swap has not happened yet.
        if (!video.currentSrc || video.currentSrc === mediaBefore) return null
        // readyState >= HAVE_METADATA. `duration` is NaN until then, so it is only
        // meaningful once this is true — hence both travel together.
        return { hasMetadata: video.readyState >= 1, duration: video.duration }
      },
      getTime: () => this.getCurrentTime(),
      seek: (to) => void this.seekTo(to),
      // Arrive PAUSED and let whoever opens the card start playback: otherwise the saved
      // moment plays as we land, and again a beat later when the card replays it.
      // Pausing once, after a completed seek, is safe — the earlier attempt that wedged
      // the player pinned it repeatedly WHILE the media was still loading (DD-23).
      hold: () => void this.pause(),
      isPlaying: () => !this.isPaused(),
      release: () => void this.play(),
    })
  }

  /**
   * Ask YouTube's router to navigate in-page. Returns whether it accepted.
   *
   * `ytd-app` handles a `yt-navigate` event carrying a navigation endpoint — the same
   * object its own links use. The handler runs SYNCHRONOUSLY, so by the time
   * dispatchEvent returns the URL has already changed if the request landed; that
   * makes "did it work?" a plain check instead of a timer, and a router that stops
   * accepting the event degrades straight to the full reload. It also fires YouTube's
   * usual yt-navigate-start/finish pair, so the navigation trigger (DD-22) picks the
   * remount up through the ordinary path — nothing special-cases a deck jump.
   */
  private requestInPageNavigation(videoId: string, url: string): boolean {
    const app = document.querySelector(YT_APP_SELECTOR)
    if (!app || !videoId) return false
    try {
      app.dispatchEvent(
        new CustomEvent('yt-navigate', {
          detail: { endpoint: watchNavigationEndpoint(videoId, url) },
          bubbles: true,
          composed: true,
        }),
      )
    } catch {
      return false
    }
    return this.getCurrentVideoId() === videoId
  }

  getCurrentVideoId(): string {
    // Cheap URL parse (no DOM), safe to call every frame. Mirrors the `v` param
    // used by getCurrentVideoInfo, but without the title querySelector cost.
    try {
      return new URL(location.href).searchParams.get('v') ?? ''
    } catch {
      return ''
    }
  }

  getPlayerRoot(): Element | null {
    for (const sel of PLAYER_SELECTORS) {
      try {
        const el = document.querySelector(sel)
        if (el) return el
      } catch {
        // Ignore malformed-selector / detached-DOM edge cases and keep probing.
      }
    }
    return null
  }

  getCaptionLayerAnchor(): Element | null {
    // Rolling-subtitles CAPTION-LAYER mount (spike). YouTube's native caption
    // container (.ytp-caption-window-container) is a DIRECT child of #movie_player
    // and shares the player's caption stacking layer: it paints OVER the <video>
    // (the video container is z-index 10) but UNDER the chrome controls and popup
    // menus (bottom bar z-index 59, settings/quality/context popups z-index 2300).
    // We insert our strip host as this container's SIBLING inside #movie_player so
    // the strip inherits that exact layer for free — over the video, under the UI —
    // and rides the player into fullscreen automatically (the layer is INSIDE the
    // fullscreen element). Returns the anchor to insert AFTER, or null until captions
    // have rendered at least once (the container is created lazily by YouTube; the
    // caller falls back to appending to the player root, which stacks the same).
    return this.getPlayerRoot()?.querySelector(CAPTION_CONTAINER_SELECTOR) ?? null
  }

  getControlBarAnchor(): Element | null {
    // The right-hand control cluster of the bottom bar. Our INTERACTIVE back-to-now
    // pill is inserted here as a SIBLING of the native buttons (subtitles / settings /
    // fullscreen), so — unlike the passive caption-layer strip that sits UNDER the
    // controls — it renders ABOVE the video controls and is clickable, and it follows
    // the control bar's own auto-hide (visible only while the controls are shown).
    // Null until the control bar is rendered; the caller retries on the next frame.
    return this.getPlayerRoot()?.querySelector(RIGHT_CONTROLS_SELECTOR) ?? null
  }

  setNativeCaptionsHidden(hidden: boolean): void {
    // Page-level style (the native line lives in the page DOM, not our shadow
    // host). `opacity: 0` rather than `display: none`: it keeps YouTube's own
    // caption layout untouched (no reflow/observer thrash) while making the line
    // invisible under our strip. Idempotent — remove/insert a single <style>.
    //
    // Crucially we hide the caption WINDOWS (the container's children), NOT the
    // `.ytp-caption-window-container` itself. YouTube fades/hides its captions
    // by driving the CONTAINER's own opacity/display/visibility (e.g. when the
    // fullscreen recommendations panel slides up). If we clobbered the
    // container's opacity we'd mask that intent and could never tell YouTube is
    // suppressing its own line — so `nativeCaptionsSuppressed()` below can read
    // the container's YouTube-owned style while our override only dims the
    // windows inside it. (feasibility §3, fullscreen/layout row.)
    //
    // Also `pointer-events: none`: the native caption windows carry `cursor: text`
    // (getSubtitleSelectableCss) and stay hit-testable at opacity 0, so — especially in
    // FULLSCREEN, where YouTube lays them right over our strip — they'd intercept the
    // pointer and flip the cursor to a text caret on top of our (selectable) strip line.
    // Making the hidden windows click-through hands the pointer to our strip beneath them.
    const existing = document.getElementById(HIDE_CAPTIONS_STYLE_ID)
    if (hidden) {
      if (existing) return
      const style = document.createElement('style')
      style.id = HIDE_CAPTIONS_STYLE_ID
      style.textContent = `${CAPTION_CONTAINER_SELECTOR} > * { opacity: 0 !important; pointer-events: none !important; }`
      document.head.appendChild(style)
    } else {
      existing?.remove()
    }
  }

  setSkipAheadHidden(hidden: boolean): void {
    // Hide YouTube's bottom-right "Skip ahead" / suggested-action pill while our strip
    // is showing (it overlaps our area). Same page-level single-<style> pattern as
    // setNativeCaptionsHidden, but with `display: none` — we want the pill GONE, not
    // dimmed, and we don't need to preserve any YouTube layout intent here. Idempotent;
    // removing the <style> restores YouTube's own show/hide behaviour untouched.
    const existing = document.getElementById(HIDE_SKIP_AHEAD_STYLE_ID)
    if (hidden) {
      if (existing) return
      const style = document.createElement('style')
      style.id = HIDE_SKIP_AHEAD_STYLE_ID
      style.textContent = `${SUGGESTED_ACTION_SELECTOR} { display: none !important; }`
      document.head.appendChild(style)
    } else {
      existing?.remove()
    }
  }

  nativeCaptionsSuppressed(): boolean {
    // Mirror YouTube's OWN intent for its native caption line. Scoped to
    // fullscreen: that is the only layout where YouTube slides a panel (the
    // "scroll up for recommendations" / watch-next strip) over the video and
    // deliberately gets its captions out of the way. Off-fullscreen YouTube
    // keeps captions up during playback, so there is nothing to mirror and we
    // leave the windowed / theater strip behavior exactly as earlier steps
    // built it — this early return also keeps the per-frame poll cheap.
    if (!document.fullscreenElement) return false
    const container = this.getPlayerRoot()?.querySelector(CAPTION_CONTAINER_SELECTOR)
    if (!(container instanceof HTMLElement)) return false
    // Read the container's YouTube-owned style. Our hide override (above) only
    // dims the children, so display / visibility / opacity here reflect what
    // YouTube itself is doing — not our masking. Any of these going "hidden"
    // means YouTube is suppressing its line (recs panel up, fade-out, etc.).
    const cs = getComputedStyle(container)
    if (cs.display === 'none' || cs.visibility === 'hidden') return true
    const opacity = Number.parseFloat(cs.opacity)
    return Number.isFinite(opacity) && opacity < 0.1
  }

  isAdPlaying(): boolean {
    // YouTube toggles `ad-showing` / `ad-interrupting` on the player root for the
    // whole duration of an ad (pre-roll, mid-roll, post-roll). Reading the class
    // list is cheaper and more reliable than sniffing the ad module DOM, and it
    // flips exactly when the ad's <video>/timedtext swap in and out.
    const player = this.getPlayerRoot()
    if (!player) return false
    return AD_PLAYER_CLASSES.some((c) => player.classList.contains(c))
  }

  isMastheadRendered(): boolean {
    // The no-video "YouTube settled" signal (DD-20). True only when the masthead
    // element exists AND has been populated with children — a hydrated top bar, not
    // a bare stub — so the dashboard surface never paints before YouTube's own UI.
    for (const sel of MASTHEAD_SELECTORS) {
      try {
        const el = document.querySelector(sel)
        if (el && el.childElementCount > 0) return true
      } catch {
        // Ignore malformed-selector / detached-DOM edge cases and keep probing.
      }
    }
    return false
  }

  isMiniplayer(): boolean {
    // The mini-player is its own element; its `active` attribute is set only while
    // the player is pinned to the corner and cleared when it expands back to the
    // normal watch player. A single attribute-selector query, safe to poll.
    try {
      return !!document.querySelector(MINIPLAYER_ACTIVE_SELECTOR)
    } catch {
      return false
    }
  }

  isLive(): boolean {
    // Prefer the class YouTube stamps on the player root; fall back to the live
    // badge in the control bar. Either present ⇒ treat the stream as live so the
    // floor keeps native captions instead of a stale static-cue strip. A finished
    // stream that became a regular VOD has neither, so VOD is unaffected.
    const player = this.getPlayerRoot()
    if (!player) return false
    if (player.classList.contains(LIVE_PLAYER_CLASS)) return true
    try {
      // The live badge element exists in the control-bar template on EVERY video
      // (display:none on VOD), so its mere PRESENCE is a false positive that would
      // suppress our strip on all VOD. Require it to be actually VISIBLE — only a
      // real live stream shows it — via offsetParent (null when display:none is set
      // anywhere up the tree).
      const badge = player.querySelector(LIVE_BADGE_SELECTOR) as HTMLElement | null
      return !!badge && badge.offsetParent !== null
    } catch {
      return false
    }
  }

  captionsEnabled(): boolean {
    // The user's caption intent, read from the native CC toggle's `aria-pressed`
    // ("true" = captions on). Our strip hides the native line and renders its own, so
    // without consulting this the strip would ignore the user pressing the native
    // "turn subtitles off" button and keep showing. DEFAULT TO true when the button
    // can't be read (it's a stable control-bar element, present on every watch page) so
    // a transient DOM miss never blinks the strip off.
    const player = this.getPlayerRoot()
    const btn = (player ?? document).querySelector(SUBTITLES_BUTTON_SELECTOR)
    if (!(btn instanceof HTMLElement)) return true
    const pressed = btn.getAttribute('aria-pressed')
    if (pressed === null) return true
    return pressed === 'true'
  }

  isWithinSubtitle(node: Node | null): boolean {
    return !!elementFor(node)?.closest(CAPTION_CONTAINER_SELECTOR)
  }

  getSubtitleSelectableCss(): string {
    // Scoped to NON-AD playback (DD-21): while an ad is showing, YouTube stamps
    // `ad-showing` / `ad-interrupting` on the player root, so these rules stop
    // matching and the native captions revert to non-selectable (default cursor,
    // no text selection) the instant the ad starts — with no JS timing window. So
    // the user can never select or capture a "phrase" from ad text. The JS guard in
    // use-subtitle-capture (isAdPlaying) backs this up for a selection begun just
    // before the ad. AD_PLAYER_CLASSES lists these same classes for the JS side.
    const notAd = `.html5-video-player:not(.${AD_PLAYER_CLASSES[0]}):not(.${AD_PLAYER_CLASSES[1]})`
    return `
    ${notAd} ${CAPTION_SEGMENT_SELECTOR} { user-select: text !important; cursor: text !important; }
    ${notAd} .caption-window { cursor: text !important; }
  `
  }
}
