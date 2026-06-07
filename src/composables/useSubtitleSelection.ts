import { ref, onMounted, onUnmounted } from 'vue'
import { useYoutubePlayer } from './useYoutubePlayer'

export interface SelectedPhrase {
  text: string
  timestamp: number
  x: number
  y: number
}

export function useSubtitleSelection() {
  const selectedPhrase = ref<SelectedPhrase | null>(null)
  const { getCurrentTime } = useYoutubePlayer()

  function inCaption(e: Event): boolean {
    return !!(e.target as Element)?.closest?.('.ytp-caption-window-container')
  }

  // Offset applied to currentTime when capturing a phrase timestamp.
  // Subtitle text appears 1–3 s before the user finishes selecting it,
  // so rewinding by this amount lands closer to the start of the phrase.
  const REPLAY_OFFSET_SEC = 10

  function isInSubtitleArea(node: Node): boolean {
    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node as Element
    return !!el?.closest('.ytp-caption-window-container')
  }

  // Track whether a mousedown happened inside the caption area
  let captionMouseDown = false

  function onMousedown(e: MouseEvent) {
    if (!inCaption(e)) return
    captionMouseDown = true
    console.log('[SA] mousedown in caption — tracking for drag block')
  }

  function onMouseup() {
    if (!captionMouseDown) return
    captionMouseDown = false
    console.log('[SA] mouseup — drag tracking cleared')
  }

  // YouTube moves the caption element in its mousemove handler.
  // Blocking mousemove propagation prevents YouTube from receiving coordinates,
  // so the element stays in place. Browser text selection is OS-level and unaffected.
  function blockMousemove(e: MouseEvent) {
    if (!captionMouseDown || e.buttons !== 1) return
    e.stopPropagation()
    console.log('[SA] mousemove blocked — YouTube drag prevented')
  }

  // preventDefault on dragstart removes the HTML5 ghost image (draggable="true" side effect)
  function blockDragstart(e: DragEvent) {
    if (!inCaption(e)) return
    e.preventDefault()
    console.log('[SA] dragstart preventDefault — ghost image removed')
  }

  function handleMouseUp() {
    const selection = window.getSelection()
    console.log('[SA] handleMouseUp — selection:', JSON.stringify(selection?.toString()), '| isCollapsed:', selection?.isCollapsed)

    if (!selection || selection.isCollapsed) {
      console.log('[SA] handleMouseUp — early return: no selection or collapsed')
      return
    }

    const text = selection.toString().trim()
    console.log('[SA] handleMouseUp — text:', JSON.stringify(text))
    if (!text) return

    const range = selection.getRangeAt(0)
    const ancestor = range.commonAncestorContainer
    const inSubtitle = isInSubtitleArea(ancestor)
    console.log('[SA] handleMouseUp — ancestor:', ancestor, '| inSubtitle:', inSubtitle)
    if (!inSubtitle) return

    const rect = range.getBoundingClientRect()
    selectedPhrase.value = {
      text,
      timestamp: Math.max(0, getCurrentTime() - REPLAY_OFFSET_SEC),
      x: rect.left + rect.width / 2,
      y: rect.top,
    }
    console.log('[SA] handleMouseUp — phrase set:', selectedPhrase.value)
  }

  function clearSelection() {
    selectedPhrase.value = null
    window.getSelection()?.removeAllRanges()
  }

  onMounted(() => {
    window.addEventListener('mousedown',  onMousedown,    { capture: true })
    window.addEventListener('mouseup',    onMouseup,      { capture: true })
    window.addEventListener('mousemove',  blockMousemove, { capture: true })
    window.addEventListener('dragstart',  blockDragstart, { capture: true })
    document.addEventListener('mouseup',  handleMouseUp)
    console.log('[SA] subtitle selection listeners attached')
  })

  onUnmounted(() => {
    window.removeEventListener('mousedown',  onMousedown,    { capture: true })
    window.removeEventListener('mouseup',    onMouseup,      { capture: true })
    window.removeEventListener('mousemove',  blockMousemove, { capture: true })
    window.removeEventListener('dragstart',  blockDragstart, { capture: true })
    document.removeEventListener('mouseup',  handleMouseUp)
  })

  return { selectedPhrase, clearSelection }
}
