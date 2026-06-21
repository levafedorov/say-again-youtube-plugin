import type { VideoPlayerAdapter, VideoInfo } from './video-player-adapter'

// This adapter is the ONLY module that knows YouTube's caption/player markup.
// Every other module reaches this DOM through the VideoPlayerAdapter interface,
// so a YouTube class rename is contained to this file.
const PLAYER_SELECTORS = ['#movie_player', '.html5-video-player'] as const
const CAPTION_SEGMENT_CLASS = 'ytp-caption-segment'
const CAPTION_SEGMENT_SELECTOR = `.${CAPTION_SEGMENT_CLASS}`
const CAPTION_CONTAINER_SELECTOR = '.ytp-caption-window-container'

// Resolve the element to query from: the element itself, or a text node's parent.
function elementFor(node: Node | null): Element | null {
  if (!node) return null
  if (node.nodeType === Node.TEXT_NODE) return node.parentElement
  return node instanceof Element ? node : null
}

export class YouTubePlayerAdapter implements VideoPlayerAdapter {
  // Single seam for the underlying <video>; null when the player isn't rendered.
  // The 'video' tag-name overload already types this as HTMLVideoElement | null,
  // so no cast is needed.
  private getVideo(): HTMLVideoElement | null {
    return document.querySelector('video')
  }

  getCurrentTime(): number {
    return this.getVideo()?.currentTime ?? 0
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
    // Same video → seek in place; different video → full reload with the
    // timestamp in the `t` param (T-10: a content script can't do smooth SPA
    // cross-video navigation behind YouTube's isTrusted gate).
    const currentId = new URL(location.href).searchParams.get('v') ?? ''
    const targetId = new URL(url).searchParams.get('v') ?? ''
    if (currentId && currentId === targetId) {
      this.seekTo(timestamp)
    } else {
      const dest = new URL(url)
      if (timestamp > 0) dest.searchParams.set('t', String(Math.floor(timestamp)))
      window.location.href = dest.toString()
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

  isWithinSubtitle(node: Node | null): boolean {
    return !!elementFor(node)?.closest(CAPTION_CONTAINER_SELECTOR)
  }

  getCaptionSegment(node: Node | null): Element | null {
    return elementFor(node)?.closest(CAPTION_SEGMENT_SELECTOR) ?? null
  }

  isCaptionSegment(node: Node): boolean {
    return node instanceof Element && node.classList.contains(CAPTION_SEGMENT_CLASS)
  }

  findCaptionSegments(root: ParentNode): Element[] {
    return Array.from(root.querySelectorAll(CAPTION_SEGMENT_SELECTOR))
  }

  getSubtitleSelectableCss(): string {
    return `
    ${CAPTION_SEGMENT_SELECTOR} { user-select: text !important; cursor: text !important; }
    .caption-window { cursor: text !important; }
  `
  }
}
