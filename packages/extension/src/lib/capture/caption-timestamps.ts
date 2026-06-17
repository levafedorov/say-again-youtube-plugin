const CAPTION_SEGMENT_CLASS = 'ytp-caption-segment'

export const PLAYER_SELECTORS = ['#movie_player', '.html5-video-player'] as const

export function findPlayerRoot(): Element | null {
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

export interface CaptionTimestamps {
  getSegmentTime(segment: Element): number | undefined
  disconnect(): void
}

export function createCaptionTimestamps(
  getCurrentTime: () => number,
): CaptionTimestamps {
  const timestamps = new WeakMap<Element, number>()

  function indexSegments(root: Element | Document) {
    root.querySelectorAll(`.${CAPTION_SEGMENT_CLASS}`).forEach((seg) => {
      if (!timestamps.has(seg)) {
        timestamps.set(seg, getCurrentTime())
      }
    })
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.classList.contains(CAPTION_SEGMENT_CLASS)) {
          timestamps.set(node, getCurrentTime())
        }
        // Also catch segments nested inside newly added subtree nodes
        node.querySelectorAll(`.${CAPTION_SEGMENT_CLASS}`).forEach((seg) => {
          if (!timestamps.has(seg)) {
            timestamps.set(seg, getCurrentTime())
          }
        })
      }
    }
  })

  // Scope the observer to the player root. If it isn't in the DOM yet (e.g. the
  // UI mounted before YouTube rendered the player on an SPA navigation), skip
  // observing entirely rather than watching all of document.body — body mutates
  // constantly on YouTube, which would make this callback a hot path for no
  // benefit. resolveTimestamp's currentTime path covers the unindexed case.
  const playerRoot = findPlayerRoot()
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
