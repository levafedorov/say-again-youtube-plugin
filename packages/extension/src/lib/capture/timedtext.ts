// Shared YouTube timedtext (json3) parsing + selection→time matching.
// Used by the json3-based prototype timing sources.

export interface TranscriptWord {
  /** Normalized token (lowercase, punctuation-stripped) — the timing/match key. */
  w: string
  startMs: number
  /**
   * Original display form of the word: real case + any trailing punctuation
   * (".", ",", …). Present on words produced by `parseJson3Cues`; used to render the
   * live karaoke line so it reads the same as the history lines (punctuation matters
   * for shadowing). Absent on the flat `parseJson3` words (capture-timing only).
   */
  disp?: string
}

/**
 * A caption line/cue: the full readable text of one json3 `event` plus its member
 * words (with per-word spoken times for ASR, cue-start times for manual captions).
 * Used for line-level rendering/counting; the flat `TranscriptWord[]` from
 * `parseJson3` remains the per-word timing source used by the MVP capture path.
 */
export interface TranscriptCue {
  startMs: number
  text: string
  words: TranscriptWord[]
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
 * A display word carrying both its normalized token and its original form, plus a
 * flag for whether it ends a sentence/clause — the preferred line-break point.
 */
interface PunctWord {
  disp: string
  w: string
  startMs: number
  endsClause: boolean
  /** Gap (ms) from this word's start to the NEXT word's start; Infinity for the last. */
  gapAfter: number
}

// Trailing punctuation that ends a sentence or clause: the natural, shadowing-friendly
// place to break a line. Latin `. , ! ? ; :` plus the common full-width CJK marks so
// non-Latin transcripts still segment sensibly.
const CLAUSE_END_RE = /[.,!?;:…、。，！？；：]$/

// Line-length guardrails (in words) for `parseJson3Cues` segmentation:
//   • MIN — never break BELOW this, so a stray "Yes." / a tiny pause is merged forward
//     into a line long enough to be a useful shadowing chunk ("not shorter than N").
//   • MAX — always break AT this, so a fast run with no pause/punctuation in sight
//     can't grow without bound.
// Both are deliberately simple knobs — tune to taste.
const MIN_CUE_WORDS = 4
const MAX_CUE_WORDS = 12
// A start-to-start gap at least this long between two consecutive words is treated as a
// speech PAUSE — a natural phrase boundary and the primary break signal for the
// punctuation-LESS auto-captions (ASR), which YouTube emits as lowercase words with no
// periods/commas. (Manual captions add punctuation, which breaks first; ASR relies on
// this.) Between-words spacing in fluent speech is ~200–400 ms, so 700 ms cleanly marks
// a real pause. Tune to taste — lower = shorter, more frequent lines.
const PAUSE_GAP_MS = 700

/**
 * Flatten json3 events/segs into an ordered list of display words, preserving each
 * word's real case + trailing punctuation and marking clause-ending words. A seg may
 * hold several whitespace-separated pieces (manual captions); they share the seg
 * start. A pure-punctuation piece (rare) attaches to the previous word so the break
 * lands there.
 */
function flattenPunctuatedWords(json: unknown): PunctWord[] {
  const out: PunctWord[] = []
  const events = (json as { events?: unknown[] })?.events
  if (!Array.isArray(events)) return out
  for (const ev of events as Array<{ tStartMs?: number; segs?: Array<{ utf8?: unknown; tOffsetMs?: number }> }>) {
    if (!ev || !Array.isArray(ev.segs)) continue
    const base = typeof ev.tStartMs === 'number' ? ev.tStartMs : 0
    for (const seg of ev.segs) {
      const text = seg?.utf8
      if (typeof text !== 'string') continue
      const segStart = base + (typeof seg.tOffsetMs === 'number' ? seg.tOffsetMs : 0)
      for (const raw of text.split(/\s+/).filter(Boolean)) {
        // Strip a LEADING ">>"/">>>" speaker-change marker (a CEA-608/708 caption
        // convention for "new speaker" — never actually spoken). Only a leading run of
        // '>' is removed, so a title written like "<<Названия>>" (which starts with '<')
        // is never touched, and a standalone ">>" collapses to empty and is dropped.
        const piece = raw.replace(/^>{2,}/, '')
        if (!piece) continue
        const norm = tokenize(piece).join(' ')
        if (!norm) {
          // Pure punctuation ("...", "—"): fold it onto the previous word's display so
          // the clause break is registered on a real word, not a lone symbol.
          const prev = out[out.length - 1]
          if (prev) {
            prev.disp += piece
            if (CLAUSE_END_RE.test(piece)) prev.endsClause = true
          }
          continue
        }
        out.push({
          disp: piece,
          w: norm,
          startMs: segStart,
          endsClause: CLAUSE_END_RE.test(piece),
          gapAfter: Infinity,
        })
      }
    }
  }
  // Second pass: fill each word's start-to-start gap to the next (Infinity for the last)
  // so the segmenter can break on speech pauses. Guard against non-monotonic times
  // (rare overlapping segs) by flooring at 0.
  for (let i = 0; i < out.length - 1; i++) {
    out[i].gapAfter = Math.max(0, out[i + 1].startMs - out[i].startMs)
  }
  return out
}

/**
 * Parse a json3 payload into readable line/cue objects, re-segmented by natural speech
 * boundaries rather than by YouTube's time-windowed events: a line ends at a speech
 * PAUSE (a >= PAUSE_GAP_MS gap to the next word) or at sentence/clause PUNCTUATION, but
 * only once it holds at least `MIN_CUE_WORDS`, and is force-broken at `MAX_CUE_WORDS`.
 * Pauses are the primary signal because auto-captions (ASR) carry NO punctuation — just
 * lowercase words with per-word times; manual captions add punctuation, which breaks
 * first. The result is lines that fall on phrase boundaries — friendlier for shadowing
 * than the raw ASR windows. Additive to `parseJson3` (the untouched flat-word source
 * for MVP capture timing). Each cue's `startMs` is its first word's spoken time; its
 * `words` carry the `disp` form so the live karaoke line reads like the history lines.
 */
export function parseJson3Cues(json: unknown): TranscriptCue[] {
  const flat = flattenPunctuatedWords(json)
  const out: TranscriptCue[] = []
  let cur: PunctWord[] = []
  const flush = (): void => {
    if (!cur.length) return
    out.push({
      startMs: cur[0].startMs,
      text: cur.map((p) => p.disp).join(' '),
      words: cur.map((p) => ({ w: p.w, startMs: p.startMs, disp: p.disp })),
    })
    cur = []
  }
  for (const pw of flat) {
    cur.push(pw)
    const boundary = pw.endsClause || pw.gapAfter >= PAUSE_GAP_MS
    if ((boundary && cur.length >= MIN_CUE_WORDS) || cur.length >= MAX_CUE_WORDS) flush()
  }
  flush()
  return out
}

// Nominal spoken length (ms) of a word when the selection ends at the very last
// transcript word (no "next word start" to bound it) — see findSelectionEndMs.
const DEFAULT_LAST_WORD_MS = 600

/**
 * Locate the occurrence of `selectedText` in the transcript, returning the START INDEX of
 * its first word and how many words matched. Disambiguates repeated phrases by preferring
 * the occurrence whose start is at/just before the current playback time (the on-screen
 * caption was spoken slightly earlier than now). Falls back to the first word alone (match
 * length 1) when the full phrase isn't found as a consecutive run.
 */
function chooseSelectionMatch(
  words: TranscriptWord[],
  selectedText: string,
  currentTimeMs: number,
): { index: number; length: number; full: boolean } | undefined {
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
  let matchLength = sel.length
  let full = true
  if (!candidates.length) {
    // Fall back to matching just the first word (the run wasn't found; span then unknown).
    for (let i = 0; i < words.length; i++) {
      if (words[i].w === sel[0]) candidates.push(i)
    }
    matchLength = 1
    full = false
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
  return { index: chosen, length: matchLength, full }
}

/**
 * Find the spoken start time (ms) of the first word of `selectedText` within the
 * transcript, or undefined if not found.
 */
export function findSelectionStartMs(
  words: TranscriptWord[],
  selectedText: string,
  currentTimeMs: number,
): number | undefined {
  const m = chooseSelectionMatch(words, selectedText, currentTimeMs)
  return m ? words[m.index].startMs : undefined
}

/**
 * Find the spoken END time (ms) of `selectedText` — the start of the word AFTER its last
 * word (words carry only start times, so start-to-start spacing IS a word's span). This
 * is the true end of the SELECTED PHRASE, which a loop/replay must use instead of the
 * enclosing cue's boundary: a sub-phrase must stop at the phrase (not run to the next
 * line), and a phrase spanning two lines must play through to its real end on the second
 * line. When the selection ends at the very last transcript word, fall back to a nominal
 * word length. Undefined if the phrase isn't found (caller falls back to the cue boundary).
 */
export function findSelectionEndMs(
  words: TranscriptWord[],
  selectedText: string,
  currentTimeMs: number,
): number | undefined {
  const m = chooseSelectionMatch(words, selectedText, currentTimeMs)
  // Only trust the end when the WHOLE phrase matched as a consecutive run. On a first-word
  // fallback (a multi-word phrase not found — e.g. a saved card replayed against a
  // re-generated / manual transcript) the "end" would be ~one word past the start, so
  // report undefined and let the caller fall back to the cue boundary.
  if (!m || !m.full) return undefined
  const lastIdx = Math.min(m.index + m.length - 1, words.length - 1)
  const after = words[lastIdx + 1]
  return after ? after.startMs : words[lastIdx].startMs + DEFAULT_LAST_WORD_MS
}

/**
 * The spoken start times (ms) of each word of `selectedText`, in order — the
 * in-card karaoke timeline (Story 8.3, FR30). Trusted only on a FULL consecutive
 * match (same discipline as findSelectionEndMs): a first-word fallback would put
 * the highlight on the wrong words, and a misaligned highlight must never be shown.
 */
export function findSelectionWordStarts(
  words: TranscriptWord[],
  selectedText: string,
  currentTimeMs: number,
): number[] | undefined {
  const m = chooseSelectionMatch(words, selectedText, currentTimeMs)
  if (!m || !m.full) return undefined
  return Array.from({ length: m.length }, (_, j) => words[m.index + j].startMs)
}
