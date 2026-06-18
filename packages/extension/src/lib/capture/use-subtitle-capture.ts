import { ref, onMounted, onUnmounted } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'
import type { CaptionTimestamps } from './caption-timestamps'
import { resolveTimestamp } from './resolve-timestamp'

export interface SelectedPhrase {
  text: string
  timestamp: number
  x: number
  y: number
}

export function useSubtitleCapture(
  adapter: VideoPlayerAdapter,
  captionTimestamps: CaptionTimestamps,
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
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return
    const text = selection.toString().trim()
    if (!text) return
    const range = selection.getRangeAt(0)
    if (!adapter.isWithinSubtitle(range.commonAncestorContainer)) return

    const rect = range.getBoundingClientRect()

    // Find the segment containing the first selected word for timestamp lookup
    const segment = adapter.getCaptionSegment(range.startContainer)

    const timestamp = resolveTimestamp({
      segment,
      getSegmentTime: (el) => captionTimestamps.getSegmentTime(el),
      currentTime: adapter.getCurrentTime(),
    })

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
