import type { CaptionTimingSource } from './timing-source'
import { parseJson3, findSelectionStartMs, type TranscriptWord } from './timedtext'

// PROTOTYPE: json3 timedtext via main-world sniffer (response body).
// The main-world sniffer posts the player's raw timedtext body; we parse it
// directly (no re-fetch). Real per-word spoken times. No extra permissions.
const HEAD_START_SEC = 2.2

export function createMainWorldBodyTimingSource(): CaptionTimingSource {
  let words: TranscriptWord[] = []

  const onMessage = (e: MessageEvent) => {
    const d = e.data as { source?: string; type?: string; body?: string }
    if (d?.source !== 'sayagain-sniffer' || d.type !== 'timedtext-body' || !d.body) return
    try {
      const parsed = parseJson3(JSON.parse(d.body))
      if (parsed.length) {
        words = parsed
        console.log('[SayAgain] transcript parsed:', words.length, 'words; first:', words[0])
      } else {
        console.warn('[SayAgain] timedtext body parsed but 0 words')
      }
    } catch (err) {
      console.warn('[SayAgain] timedtext body is not json3:', err)
    }
  }
  window.addEventListener('message', onMessage)

  return {
    getTimeForSelection(range, currentTimeSec) {
      if (!words.length) {
        console.warn('[SayAgain] selection but no transcript yet — using fallback')
        return undefined
      }
      const ms = findSelectionStartMs(words, range.toString(), currentTimeSec * 1000)
      const seek = ms == null ? undefined : Math.max(0, ms / 1000 - HEAD_START_SEC)
      console.log(
        '[SayAgain] selection:', JSON.stringify(range.toString()),
        '| matched startMs:', ms,
        '| currentTime:', currentTimeSec.toFixed(2),
        '| seek →:', seek?.toFixed(2),
      )
      return seek
    },
    disconnect() {
      window.removeEventListener('message', onMessage)
    },
  }
}
