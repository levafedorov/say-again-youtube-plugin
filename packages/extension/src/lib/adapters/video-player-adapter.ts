export interface VideoInfo {
  platform: string
  videoId: string
  videoTitle: string
  videoUrl: string
}

export interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): boolean
  getCurrentVideoInfo(): VideoInfo
  navigateTo(url: string, timestamp: number): void
  getSubtitleContainer(): Element | null

  // ── Caption DOM capabilities ────────────────────────────────────────────
  // All knowledge of the platform's caption/player markup lives behind these
  // methods, so the capture and observer code stays platform-agnostic.

  /** Root player element used to scope DOM observation; null if not yet rendered. */
  getPlayerRoot(): Element | null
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
