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

const CAPTION_CONTAINER = '.ytp-caption-window-container'
const CAPTION_SEGMENT = '.ytp-caption-segment'

function inCaption(e: Event): boolean {
  return !!(e.target as Element)?.closest?.(CAPTION_CONTAINER)
}

function isInSubtitleArea(node: Node): boolean {
  const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element)
  return !!el?.closest(CAPTION_CONTAINER)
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
    if (inCaption(e)) captionMouseDown = true
  }

  function handleMouseUpCapture(e: MouseEvent) {
    captionMouseDown = false
  }

  function handleMouseMove(e: MouseEvent) {
    if (captionMouseDown && e.buttons === 1) e.stopPropagation()
  }

  function handleDragStart(e: DragEvent) {
    if (inCaption(e)) e.preventDefault()
  }

  function handleMouseUp() {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return
    const text = selection.toString().trim()
    if (!text) return
    const range = selection.getRangeAt(0)
    if (!isInSubtitleArea(range.commonAncestorContainer)) return

    const rect = range.getBoundingClientRect()

    // Find the segment containing the first selected word for timestamp lookup
    const startNode = range.startContainer
    const startEl =
      startNode.nodeType === Node.TEXT_NODE ? startNode.parentElement : (startNode as Element)
    const segment = startEl?.closest(CAPTION_SEGMENT) ?? null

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
