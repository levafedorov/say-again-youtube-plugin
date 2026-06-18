import type { CaptionTimingSource } from './timing-source'
import { parseJson3, findSelectionStartMs, type TranscriptWord } from './timedtext'

// PROTOTYPE: json3 timedtext via main-world sniffer (response body).
// The main-world sniffer posts the player's raw timedtext body; we parse it
// directly (no re-fetch). Real per-word spoken times. No extra permissions.
const HEAD_START_SEC = 0.3

export function createMainWorldBodyTimingSource(): CaptionTimingSource {
  let words: TranscriptWord[] = []

  const onMessage = (e: MessageEvent) => {
    const d = e.data as { source?: string; type?: string; body?: string }
    if (d?.source !== 'sayagain-sniffer' || d.type !== 'timedtext-body' || !d.body) return
    try {
      const parsed = parseJson3(JSON.parse(d.body))
      if (parsed.length) words = parsed
    } catch {
      /* body wasn't json3 (e.g. XML fmt) — ignore for this prototype */
    }
  }
  window.addEventListener('message', onMessage)

  return {
    getTimeForSelection(range, currentTimeSec) {
      if (!words.length) return undefined
      const ms = findSelectionStartMs(words, range.toString(), currentTimeSec * 1000)
      return ms == null ? undefined : Math.max(0, ms / 1000 - HEAD_START_SEC)
    },
    disconnect() {
      window.removeEventListener('message', onMessage)
    },
  }
}
