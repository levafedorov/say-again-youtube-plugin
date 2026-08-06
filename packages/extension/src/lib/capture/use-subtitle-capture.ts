import { ref, onMounted, onUnmounted } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'
import type { CaptionTimingSource } from './timing-source'
import { expandRangeToWords } from './expand-selection'
import { getSelectionWithin } from '../platform/shadow-selection'

export interface SelectedPhrase {
  text: string
  timestamp: number
  x: number
  y: number
  /** Present when the popup reopens as a saved deck card's replica (Story 8.2, FR29):
   *  the single selectedPhrase watcher in content/App.vue presets the stored
   *  translation instead of calling the translate API (T-59) and opens the popup in
   *  the saved state. Carried ON the phrase so the intent and the phrase are atomic
   *  across the watcher's reset cascade (DD-17). */
  preset?: {
    translation: string | null
    lang: string | null
    cardId: string
  }
}

// Used only when the timing source has no answer (transcript not yet loaded,
// word not indexed). currentTime − this lands roughly near the phrase. Exported so the
// rolling strip's own last-resort replay time (RollingSubtitles) uses the SAME head-start
// instead of a second hardcoded 0.75.
export const FALLBACK_HEAD_START_SEC = 0.75

export function useSubtitleCapture(
  adapter: VideoPlayerAdapter,
  timing: CaptionTimingSource,
) {
  const selectedPhrase = ref<SelectedPhrase | null>(null)
  let captionMouseDown = false

  function clearSelection() {
    selectedPhrase.value = null
    // Also clear the native text selection so the subtitle doesn't stay
    // highlighted after dismiss (Esc in particular never collapses it).
    window.getSelection()?.removeAllRanges()
  }

  function handleMouseDown(e: MouseEvent) {
    if (adapter.isWithinSubtitle(e.target as Node | null)) captionMouseDown = true
  }

  function handleMouseUpCapture(e: MouseEvent) {
    captionMouseDown = false
  }

  function handleMouseMove(e: MouseEvent) {
    if (captionMouseDown && e.buttons === 1) e.stopPropagation()
  }

  function handleDragStart(e: DragEvent) {
    if (adapter.isWithinSubtitle(e.target as Node | null)) e.preventDefault()
  }

  function handleMouseUp() {
    // While an ad is playing, no subtitle interaction (DD-21, AC-87). This is the
    // ONE place a native-caption selection becomes a selectedPhrase, so guarding it
    // here covers the whole downstream pipeline (popup open, translate, save) — the
    // selectable-caption CSS is also ad-scoped, but this backs up a selection begun
    // just before the ad (or via triple-click).
    if (adapter.isAdPlaying()) return
    // Read through the one home for selection reads (lib/platform/shadow-selection.ts,
    // DD-33). THIS path is the one that does not need the shadow behaviour at all —
    // YouTube's own caption nodes are ordinary light DOM, so the root is the document
    // and both engines already agree. It goes through the seam anyway for the reason
    // the seam exists: the alternative is two ways of asking the same question in the
    // same feature, and the next person has to work out which of them is the one that
    // was thought about. What it costs here is one extra check — that the selection
    // really is in this document — which the `isWithinSubtitle` guard below then
    // narrows to the caption area proper.
    const selection = getSelectionWithin(document)
    if (!selection || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!adapter.isWithinSubtitle(range.commonAncestorContainer)) return
    // Snap a partial-word drag out to whole words (redesign fix), then read the text +
    // geometry from the EXPANDED range so the saved phrase, rect, and timing all match.
    expandRangeToWords(range)
    const text = range.toString().trim()
    if (!text) return

    const rect = range.getBoundingClientRect()

    const currentTime = adapter.getCurrentTime()
    const timestamp =
      timing.getTimeForSelection(range, currentTime) ??
      Math.max(0, currentTime - FALLBACK_HEAD_START_SEC)

    selectedPhrase.value = {
      text,
      timestamp,
      x: rect.left + rect.width / 2,
      y: rect.top,
    }
  }

  onMounted(() => {
    window.addEventListener('mousedown', handleMouseDown, { capture: true })
    window.addEventListener('mouseup', handleMouseUpCapture, { capture: true })
    window.addEventListener('mousemove', handleMouseMove, { capture: true })
    window.addEventListener('dragstart', handleDragStart, { capture: true })
    document.addEventListener('mouseup', handleMouseUp)
  })

  onUnmounted(() => {
    window.removeEventListener('mousedown', handleMouseDown, { capture: true })
    window.removeEventListener('mouseup', handleMouseUpCapture, { capture: true })
    window.removeEventListener('mousemove', handleMouseMove, { capture: true })
    window.removeEventListener('dragstart', handleDragStart, { capture: true })
    document.removeEventListener('mouseup', handleMouseUp)
  })

  return { selectedPhrase, clearSelection }
}
