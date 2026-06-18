import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'

export interface CaptionTimestamps {
  getSegmentTime(segment: Element): number | undefined
  disconnect(): void
}

export function createCaptionTimestamps(adapter: VideoPlayerAdapter): CaptionTimestamps {
  const timestamps = new WeakMap<Element, number>()

  function indexSegments(root: ParentNode) {
    for (const seg of adapter.findCaptionSegments(root)) {
      if (!timestamps.has(seg)) {
        timestamps.set(seg, adapter.getCurrentTime())
      }
    }
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue
        if (adapter.isCaptionSegment(node)) {
          timestamps.set(node, adapter.getCurrentTime())
        }
        // Also catch segments nested inside newly added subtree nodes
        indexSegments(node)
      }
    }
  })

  // Scope the observer to the player root. If it isn't in the DOM yet (e.g. the
  // UI mounted before YouTube rendered the player on an SPA navigation), skip
  // observing entirely rather than watching all of document.body — body mutates
  // constantly on YouTube, which would make this callback a hot path for no
  // benefit. resolveTimestamp's currentTime path covers the unindexed case.
  const playerRoot = adapter.getPlayerRoot()
  if (playerRoot) {
    indexSegments(playerRoot)
    observer.observe(playerRoot, { childList: true, subtree: true })
  }

  return {
    getSegmentTime(segment: Element): number | undefined {
      return timestamps.get(segment)
    },
    disconnect() {
      observer.disconnect()
    },
  }
}
