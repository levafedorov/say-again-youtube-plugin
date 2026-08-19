import type { CaptionTimingSource } from './timing-source'
import { parseJson3, parseJson3Cues, findSelectionStartMs, type TranscriptWord, type TranscriptCue } from './timedtext'
import { PRECISE_HEAD_START_SEC } from '../tuning'

// PROTOTYPE: json3 timedtext via main-world sniffer (response body).
// The main-world sniffer posts the player's raw timedtext body; we parse it
// directly (no re-fetch). Real per-word spoken times. No extra permissions.
// The head-start applied to those times is tuned in lib/tuning.ts (§3).

/**
 * The ONE conflict kind the MAIN-world sniffer may announce over this channel — a
 * private literal held on THIS side of the boundary, used to recognise the message and
 * never taken from it. The isolated side owns the vocabulary; the page merely knocks.
 */
const ASR_TRACK_MISMATCH = 'asr_track_mismatch'

/**
 * Ask the long-lived MAIN-world sniffer to replay the buffered transcript for the
 * given video (Step 3 nav-gap fix). Called on content-script mount: if the
 * timedtext response already fired before this fresh mount attached its listener,
 * the sniffer answers with the buffered body as a normal `timedtext-body` message,
 * so the new video's strip is populated instead of staying empty. A no-op on the
 * sniffer side when nothing is buffered for that video.
 */
export function requestBufferedTranscript(videoId: string): void {
  window.postMessage({ source: 'sayagain-content', type: 'request-timedtext', videoId }, '*')
}

/**
 * Ask the long-lived MAIN-world sniffer to auto-enable captions and select the ASR
 * (auto-generated, original-language) track for the given video (Variant 1). The
 * caption-enable logic must run in the MAIN world because the isolated content script
 * cannot call `#movie_player`'s JS methods; this thin call just posts the request and
 * the sniffer does the work. Called ONCE per video from App.vue's onMounted (App.vue
 * re-mounts on SPA navigation, so a new /watch page re-triggers it). Selecting the ASR
 * track makes YouTube fetch its timedtext, which the sniffer already captures → the
 * strip is fed with original-language auto-captions (per-word karaoke) with no CC click.
 */
export function requestAutoEnableCaptions(videoId: string): void {
  window.postMessage({ source: 'sayagain-content', type: 'request-auto-captions', videoId }, '*')
}

/**
 * Ask the MAIN-world sniffer whether this video carries caption tracks at all (DW-71).
 *
 * The answer comes from `ytInitialPlayerResponse`, which only the MAIN world can read —
 * hence the same postMessage wire the transcript uses rather than a second mechanism.
 * Called once per video from App.vue's onMounted, beside requestBufferedTranscript, so
 * it is re-asked on every SPA navigation: the page-level response is per-document and
 * YouTube navigates without reloading, so a per-document read would answer the NEXT
 * video with the PREVIOUS one's caption list.
 */
export function requestCaptionTracks(videoId: string): void {
  window.postMessage({ source: 'sayagain-content', type: 'request-caption-tracks', videoId }, '*')
}

/**
 * Listen for the two DW-71 answers the sniffer sends back — kept separate from the
 * timing source above because this is availability, not timing: it says whether a
 * transcript is still COMING, not when a word was spoken.
 *
 *   `caption-tracks`          — how many caption tracks the server declared (0 = the
 *                               video genuinely has none, the one case where the plain
 *                               "No subtitles here" notice is true).
 *   `auto-captions-exhausted` — the sniffer has run out of attempts and nothing landed,
 *                               so the skeleton must stop shimmering and give way.
 *   `subtitle-conflict`       — the multi-audio ASR fall-through (SRS §4.19, `subtitle_conflict_detected`). Analytics
 *                               only: it changes nothing on screen.
 *
 * The first two carry the videoId they belong to; the caller matches it against the
 * video on screen before believing them. Returns an unsubscribe for onUnmounted.
 *
 * THIS CHANNEL IS PAGE-WRITABLE, and the third handler is where that matters. `window`
 * message events on youtube.com can be posted by YouTube's own scripts and by any other
 * extension running in the page, so nothing arriving here is trusted input. The other
 * two handlers only ever move numbers that decide whether a skeleton shimmers. The
 * conflict one feeds an analytics event, so it is handled by CONSTRUCTION, never by
 * forwarding: this listener checks the announced kind against its own literal and then
 * calls a NO-ARGUMENT callback. Nothing from `event.data` reaches `track`. The property
 * allowlist would constrain the key and the enum, but a page-controlled value that
 * happened to be a legal enum member would still have got through — so the value never
 * comes from the page at all.
 *
 * WHAT THE VALUE BEING SAFE DOES NOT COVER: HOW OFTEN. Constructing the event stops the
 * page choosing what is said; it does nothing about the page choosing how many times it
 * is said, and the count is the whole of this event. So the conflict is announced AT
 * MOST ONCE per listener — which is once per mounted video, matching both the sniffer's
 * own per-video guard on the far side and the once-per-document latch its sibling
 * `foreign_mutation` already has. Without the latch a single script sitting on this
 * channel could fill the 200-slot analytics queue (which drops the OLDEST) with copies
 * of one event and evict every real one, and could keep the 30-minute session window
 * permanently refreshed so `session_started` never fires again. Neither is user-visible
 * and neither is recoverable afterwards.
 */
export function listenCaptionAvailability(handlers: {
  onCaptionTracks: (msg: { videoId: string; count: number }) => void
  onAutoCaptionsExhausted: (msg: { videoId: string }) => void
  /** The MAIN-world sniffer announced the ASR fall-through. Takes nothing, on purpose. */
  onAsrTrackMismatch?: () => void
}): () => void {
  // Per listener, therefore per mounted video: a fresh mount is a fresh fact.
  let conflictAnnounced = false
  const onMessage = (e: MessageEvent) => {
    const d = e.data as {
      source?: string
      type?: string
      videoId?: string
      count?: number
      kind?: string
    }
    if (d?.source !== 'sayagain-sniffer') return
    if (d.type === 'caption-tracks' && typeof d.count === 'number') {
      handlers.onCaptionTracks({ videoId: d.videoId ?? '', count: d.count })
    } else if (d.type === 'auto-captions-exhausted') {
      handlers.onAutoCaptionsExhausted({ videoId: d.videoId ?? '' })
    } else if (d.type === 'subtitle-conflict' && d.kind === ASR_TRACK_MISMATCH) {
      if (conflictAnnounced) return
      conflictAnnounced = true
      handlers.onAsrTrackMismatch?.()
    }
  }
  window.addEventListener('message', onMessage)
  return () => window.removeEventListener('message', onMessage)
}

/**
 * @param onTranscript optional sink for the FULL parsed transcript (words + cues +
 *   the videoId it belongs to), called every time a fresh json3 body is parsed
 *   (live OR replayed from the buffer). Rolling-subtitles uses the videoId to prove
 *   the data belongs to the video on screen now; the MVP capture path is unaffected
 *   (the private `words` list still drives selection timing exactly as before).
 */
export function createMainWorldBodyTimingSource(
  onTranscript?: (t: {
    videoId: string
    words: TranscriptWord[]
    cues: TranscriptCue[]
    /** BCP-47-ish code of the track this body came from ('' when the URL did not say). */
    lang: string
  }) => void,
): CaptionTimingSource {
  let words: TranscriptWord[] = []

  const onMessage = (e: MessageEvent) => {
    const d = e.data as {
      source?: string
      type?: string
      videoId?: string
      body?: string
      lang?: string
    }
    if (d?.source !== 'sayagain-sniffer' || d.type !== 'timedtext-body' || !d.body) return
    try {
      const json = JSON.parse(d.body)
      const parsed = parseJson3(json)
      if (parsed.length) {
        words = parsed
        // Additive: publish the full transcript (per-word list + line/cue structure),
        // tagged with the videoId it belongs to, for rendering/instrumentation.
        // parseJson3 stays the untouched MVP source.
        onTranscript?.({
          videoId: d.videoId ?? '',
          words: parsed,
          cues: parseJson3Cues(json),
          lang: typeof d.lang === 'string' ? d.lang : '',
        })
      }
    } catch {
      /* body wasn't json3 (e.g. XML fmt) — ignore for this prototype */
    }
  }
  window.addEventListener('message', onMessage)

  return {
    getTimeForSelection(range, currentTimeSec) {
      if (!words.length) return undefined
      const ms = findSelectionStartMs(words, range.toString(), currentTimeSec * 1000)
      return ms == null ? undefined : Math.max(0, ms / 1000 - PRECISE_HEAD_START_SEC)
    },
    disconnect() {
      window.removeEventListener('message', onMessage)
    },
  }
}
