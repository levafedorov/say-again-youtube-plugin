export interface VideoInfo {
  platform: string
  videoId: string
  videoTitle: string
  videoUrl: string
}

export interface VideoPlayerAdapter {
  getCurrentTime(): number
  /** The video's current playback rate (1 = normal). Loop/replay divide the nominal segment
   *  length by this to get real wall-clock time (getCurrentTime advances at the rate). */
  getPlaybackRate(): number
  seekTo(timestamp: number): boolean
  getCurrentVideoInfo(): VideoInfo
  navigateTo(url: string, timestamp: number): void

  // ── Playback control (Story 1.6, hover-to-pause) ────────────────────────
  // Commands return a boolean and queries tolerate an absent player, matching
  // the seekTo typed-failure contract (§4.9): no <video> ⇒ no-op, never throw.

  /** Pause playback. false = no <video> element (typed failure, §4.9). */
  pause(): boolean
  /** Resume playback. false = no <video> element. */
  play(): boolean
  /** True if the player is paused OR absent (absent ⇒ treat as "not playing", so hover takes no action). */
  isPaused(): boolean

  // ── Caption DOM capabilities ────────────────────────────────────────────
  // All knowledge of the platform's caption/player markup lives behind these
  // methods, so the capture and observer code stays platform-agnostic.

  /** Root player element used to scope DOM observation; null if not yet rendered. */
  getPlayerRoot(): Element | null
  /**
   * The element in the player's CAPTION LAYER that our rolling-subtitles host is
   * inserted as a SIBLING of (rolling-subtitles caption-layer mount). On YouTube
   * this is the native caption container, a direct child of the player root that
   * paints over the video but under the controls/menus; mounting our host beside it
   * puts the strip in the same layer (over video, under native UI) and rides the
   * player into fullscreen. Null until the platform has created it (captions shown
   * at least once) — the caller then falls back to the player root, which stacks the
   * same. All knowledge of WHICH element this is stays in the adapter.
   */
  getCaptionLayerAnchor(): Element | null
  /**
   * The bottom control-bar cluster our INTERACTIVE back-to-now pill is inserted into,
   * as a sibling of the native control buttons. Unlike the passive caption-layer strip
   * (which sits under the controls), this button must render ABOVE the controls and be
   * clickable, so it lives among the native buttons and follows the control bar's
   * auto-hide. On YouTube this is the right-hand control cluster. Null until the control
   * bar exists (the caller retries next frame). DOM knowledge stays in the adapter.
   */
  getControlBarAnchor(): Element | null
  /**
   * The current video's platform id (YouTube `v` param), or '' if none. Cheap
   * (URL parse only, no DOM query) so the rolling-subtitles floor can read it
   * every rAF frame to prove a transcript belongs to the video on screen NOW —
   * never the previous video's text after an SPA navigation.
   */
  getCurrentVideoId(): string
  /**
   * Hide or restore the platform's native caption line (rolling-subtitles
   * Step 2, Option-A floor): we hide it ONLY while our own strip has live data
   * to draw in its place, and restore it the moment we don't. Idempotent.
   */
  setNativeCaptionsHidden(hidden: boolean): void
  /**
   * Hide or restore the platform's bottom-right "Skip ahead" / suggested-action pill
   * (rolling-subtitles). It overlaps our strip area, so we hide it ONLY while our strip
   * is showing (driven from the same place as setNativeCaptionsHidden) and restore it
   * the moment the strip is off — leaving YouTube's own show/hide untouched otherwise.
   * Idempotent (a single injected page-level <style>).
   */
  setSkipAheadHidden(hidden: boolean): void
  /**
   * True while the platform is itself hiding or moving its OWN caption line
   * right now (rolling-subtitles Step 4, fullscreen slice). The concrete case:
   * in fullscreen, YouTube's "scroll up for recommendations" panel slides up
   * over the video, and YouTube fades/hides its native captions so they don't
   * cover that panel. The rolling strip MIRRORS this — while suppression holds
   * we stop drawing our strip and restore native, so our overlay never covers
   * what YouTube itself is getting out of the way for. Cheap to poll each frame
   * (a fullscreen guard short-circuits to a single check off-fullscreen).
   */
  nativeCaptionsSuppressed(): boolean
  /**
   * True while a platform AD is playing over the video (rolling-subtitles floor,
   * ad slice). During an ad the on-screen `<video>` and its timedtext belong to
   * the AD, not to the content we captured — so our strip would draw the wrong
   * (content) transcript over the ad. While this holds the floor drops our strip
   * and restores native captions; the strip resumes when the ad ends. Cheap DOM
   * read (a class flag on the player root), safe to poll each frame.
   */
  isAdPlaying(): boolean
  /**
   * True while YouTube has pinned the player into the corner MINI-PLAYER
   * (rolling-subtitles floor, mini-player slice). The mini-player is a tiny
   * floating box with its own native caption line; drawing our full-width strip
   * there makes no sense and would shadow the mini controls. While this holds the
   * floor drops our strip and restores native; the strip returns when YouTube
   * expands back to the normal watch player. Cheap DOM read, safe to poll.
   */
  isMiniplayer(): boolean
  /**
   * True while the current video is a LIVE stream (rolling-subtitles floor, live
   * slice). A live stream's transcript is incremental/absent, so our static-cue
   * strip could show stale, wrong or empty text. While this holds the floor keeps
   * native captions (graceful degradation) instead of drawing a broken strip. VOD
   * (including finished streams that became regular videos) is unaffected. Cheap
   * DOM read (a live badge / class flag), safe to poll.
   */
  isLive(): boolean
  /** True if the node (or, for a text node, its parent) sits inside the caption area. */
  isWithinSubtitle(node: Node | null): boolean
  /** The caption segment element owning this node (text nodes resolve via parent); null if none. */
  getCaptionSegment(node: Node | null): Element | null
  /** True if the node itself is a caption segment element. */
  isCaptionSegment(node: Node): boolean
  /** Caption segment elements found among the descendants of the given subtree. */
  findCaptionSegments(root: ParentNode): Element[]
  /** CSS that makes the platform's captions text-selectable, injected into the host page. */
  getSubtitleSelectableCss(): string
}
