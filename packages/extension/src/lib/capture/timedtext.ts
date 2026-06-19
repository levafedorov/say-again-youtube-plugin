// Shared YouTube timedtext (json3) parsing + selection→time matching.
// Used by the json3-based prototype timing sources.

export interface TranscriptWord {
  w: string
  startMs: number
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/** Parse a YouTube timedtext json3 payload into ordered word tokens with real spoken times. */
export function parseJson3(json: unknown): TranscriptWord[] {
  const out: TranscriptWord[] = []
  const events = (json as { events?: unknown[] })?.events
  if (!Array.isArray(events)) return out
  for (const ev of events as Array<{ tStartMs?: number; segs?: Array<{ utf8?: unknown; tOffsetMs?: number }> }>) {
    if (!ev || !Array.isArray(ev.segs)) continue
    const base = typeof ev.tStartMs === 'number' ? ev.tStartMs : 0
    for (const seg of ev.segs) {
      const text = seg?.utf8
      if (typeof text !== 'string') continue
      const segStart = base + (typeof seg.tOffsetMs === 'number' ? seg.tOffsetMs : 0)
      // ASR segs are one word each; manual-caption segs may hold several — all
      // get the seg's start (per-word offsets only exist for ASR).
      for (const tok of tokenize(text)) {
        out.push({ w: tok, startMs: segStart })
      }
    }
  }
  return out
}

/**
 * Find the spoken start time (ms) of the first word of `selectedText` within the
 * transcript. Disambiguates repeated phrases by preferring the occurrence whose
 * start is at/just before the current playback time (the on-screen caption was
 * spoken slightly earlier than now).
 */
export function findSelectionStartMs(
  words: TranscriptWord[],
  selectedText: string,
  currentTimeMs: number,
): number | undefined {
  const sel = tokenize(selectedText)
  if (!sel.length || !words.length) return undefined

  const candidates: number[] = []
  for (let i = 0; i + sel.length <= words.length; i++) {
    let ok = true
    for (let j = 0; j < sel.length; j++) {
      if (words[i + j].w !== sel[j]) {
        ok = false
        break
      }
    }
    if (ok) candidates.push(i)
  }
  if (!candidates.length) {
    // Fall back to matching just the first word.
    for (let i = 0; i < words.length; i++) {
      if (words[i].w === sel[0]) candidates.push(i)
    }
  }
  if (!candidates.length) return undefined

  let chosen = candidates[0]
  let bestScore = Infinity
  for (const i of candidates) {
    const st = words[i].startMs
    // Prefer already-spoken occurrences closest to now; push future ones to the back.
    const score = st <= currentTimeMs ? currentTimeMs - st : st - currentTimeMs + 1e9
    if (score < bestScore) {
      bestScore = score
      chosen = i
    }
  }
  return words[chosen].startMs
}
