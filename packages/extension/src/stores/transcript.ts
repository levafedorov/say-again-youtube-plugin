import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { TranscriptWord, TranscriptCue } from '../lib/capture/timedtext'

// Rolling-subtitles prototype (Step 1): a reactive holder for the FULL parsed
// transcript of the CURRENT video. Historically the json3 word list lived
// privately inside the timing source and was used only to time a single manual
// capture; here we expose it (words for per-word karaoke, cues for line-level
// rendering/counting) so later steps can render a strip. Fed by the existing
// main-world sniffer + parseJson3 path — no new capture code.
//
// Lifecycle: this store is created per content-script mount (a fresh Pinia is
// built in content/index.ts on every /watch mount), so it naturally resets on
// SPA navigation. See MVP note: a cached track that triggers no fresh timedtext
// fetch will leave this empty — the overlay then honestly reports "no transcript".
//
// Step 3: the data is tagged with the `videoId` it belongs to. This is the anchor
// for the Option-A floor — the strip may hide the native caption line ONLY while
// this store holds words for the video on screen NOW, never the previous video's
// text lingering across an SPA navigation (feasibility §2 / §4.8).
// Story 7.2 (history-buffer cap / ≤50 MB NFR): a defensive upper bound on how much
// transcript we hold for one video. A normal video is far under these — a 1-hour ASR
// track is ~8-10k words / ~800 cues (a few hundred KB), so the FULL transcript + full
// scroll-back are kept untouched. The cap only trims a pathological multi-hour single
// transcript, keeping the FIRST N (the start, where playback begins), so memory stays
// bounded (~a few MB at the cap) regardless of length. The live strip's DOM cost is
// bounded separately by the deferred strip-virtualization (considerations.md) — this
// store cap bounds the DATA. MAX_WORDS is deliberately >> MAX_CUES (~8×) so the
// `perWord` discriminator (words > cues) can never be flipped by the caps themselves.
const MAX_CUES = 5000
const MAX_WORDS = 40000

export const useTranscriptStore = defineStore('transcript', () => {
  const words = ref<TranscriptWord[]>([])
  const cues = ref<TranscriptCue[]>([])
  // The video these words/cues were captured for; '' until a transcript arrives.
  const videoId = ref<string>('')

  // --- DW-71: is a transcript still COMING, or is this video simply captionless? ---
  // Two facts pushed in from the MAIN-world sniffer, both tagged with the video they
  // describe (see listenCaptionAvailability):
  //   captionTrackCount — how many caption tracks the SERVER declared for this video,
  //     read from ytInitialPlayerResponse. `null` = we have not been told yet; `0` is a
  //     real answer meaning genuinely no captions. The player's own tracklist is NOT
  //     used for this — it was measured reporting none on a video carrying 35 (DW-70).
  //   autoCaptionsExhausted — the sniffer has run out of attempts with nothing to show.
  const captionTrackCount = ref<number | null>(null)
  const autoCaptionsExhausted = ref(false)

  // When the wait for THIS video's transcript began — the moment we last reset onto a
  // video, which is the same moment the sniffer was asked for it (App.vue's onMounted).
  // It exists for the skeleton's appearance delay (SKELETON_DELAY_MS in
  // lib/player-ui/strip-visibility.ts): the transcript usually lands in a couple of
  // hundred milliseconds, and a placeholder that appears and vanishes inside that window
  // reads as a glitch on every video the person opens.
  //
  // A TIMESTAMP, NOT A TIMER, deliberately. A timer would have to be cancelled on
  // unmount and re-armed per video, and the one left running by accident is exactly the
  // failure this delay was added to prevent — the next video's skeleton appearing
  // instantly on the previous video's clock. A plain mark restarts in `reset()` with
  // every other per-video fact and has nothing to leak; the strip's existing per-frame
  // rAF supplies "now" (RollingSubtitles), so no new scheduling enters the app at all.
  const waitStartedAtMs = ref(Date.now())

  // ONLY a positive answer of zero closes the question. "We have not been told yet"
  // (null) deliberately does NOT count as "this video has no captions" — see stillTrying.
  const noCaptionTracks = computed(() => captionTrackCount.value === 0)

  // THE honesty term, defined ONCE here because two surfaces depend on it being the
  // same term and must never both show: the shimmering skeleton in the caption layer
  // (RollingSubtitles) draws while this is true, and the plain "No subtitles here"
  // notice (App.vue's player banner, and the panel footer) is held back while it is.
  //
  // AN UNKNOWN TRACK COUNT COUNTS AS "STILL TRYING" (Lev, 2026-07-29), because the cost
  // of being wrong is asymmetric. Shimmer wrongly on a video that genuinely has no
  // captions and the person waits a few seconds, then gets the honest notice when the
  // attempts run out — the fallback below already handles that. Assert "No subtitles
  // here" wrongly on a video that DOES have captions and you have told the exact lie
  // this whole change exists to remove. So when we do not know, we wait rather than
  // accuse. Only a POSITIVE zero, or exhausted attempts, hands the notice through.
  const stillTrying = computed(() => !noCaptionTracks.value && !autoCaptionsExhausted.value)

  const captured = computed(() => words.value.length > 0)
  const wordCount = computed(() => words.value.length)
  const lineCount = computed(() => cues.value.length)
  // True per-word times only exist for ASR — each word carries its OWN spoken start. Manual
  // / whole-sentence captions put a phrase in ONE json3 seg at ONE tStartMs (no per-word
  // tOffsetMs), so a whole run of words shares a single start time. (A plain "words > cues"
  // test wrongly reads a multi-word block as per-word.) So count DISTINCT word start times:
  // a per-word track has roughly one per word; a block track has far fewer (one per block).
  // Require the VAST majority of words to carry a distinct time — real ASR is ~1.0 distinct
  // per word, whereas any block/manual track is well below. The bar is 0.8 (not 0.5): a
  // manual track with 2 words per seg would sit at exactly 0.5, so 0.5 misread it as
  // per-word (karaoke pill on a shared time). Otherwise it's line-level — the strip draws
  // the block plainly with NO karaoke pill.
  const perWord = computed(() => {
    const w = words.value
    if (w.length === 0 || cues.value.length === 0) return false
    const distinctStarts = new Set(w.map((x) => x.startMs)).size
    return distinctStarts >= w.length * 0.8
  })

  function setTranscript(next: { videoId: string; words: TranscriptWord[]; cues: TranscriptCue[] }) {
    videoId.value = next.videoId
    // Cap defensively (7.2): a normal video is under the limit so this is a no-op and
    // the full transcript is kept; only a pathological multi-hour track is trimmed.
    words.value = next.words.length > MAX_WORDS ? next.words.slice(0, MAX_WORDS) : next.words
    cues.value = next.cues.length > MAX_CUES ? next.cues.slice(0, MAX_CUES) : next.cues
  }

  // Record what the sniffer told us about THIS video's caption tracks (DW-71). A reply
  // for a different video is dropped: YouTube navigates without reloading, so a late
  // answer for the page we just left would otherwise decide whether the page we are on
  // shimmers. Same tag-match discipline the strip's Option-A floor uses.
  function setCaptionTracks(next: { videoId: string; count: number }) {
    if (next.videoId !== videoId.value) return
    captionTrackCount.value = next.count
  }

  // The sniffer stopped trying and nothing arrived — stop shimmering and let the plain
  // notice through. Same per-video guard as above.
  function markAutoCaptionsExhausted(forVideoId: string) {
    if (forVideoId !== videoId.value) return
    autoCaptionsExhausted.value = true
  }

  // Drop the previous video's data. `nextVideoId` marks which video we are now
  // waiting on (words stay empty → captured false → native captions visible) so a
  // late/stale reply for a DIFFERENT video can't be mistaken for the current one.
  // The DW-71 caption-availability facts reset WITH it: they describe one video, and
  // carrying "this one has no tracks" or "we gave up" into the next video would make
  // the new page refuse to shimmer on the previous page's evidence — and back to the
  // "unknown" that, per the asymmetry above, means we wait rather than accuse.
  // …and the wait clock restarts here with them, for the same reason: it describes ONE
  // video's wait. Carrying it across a navigation would hand the new video a wait that
  // already looks long, so its skeleton would appear on the first frame — the flash the
  // delay exists to remove, moved rather than fixed.
  function reset(nextVideoId = '') {
    videoId.value = nextVideoId
    words.value = []
    cues.value = []
    captionTrackCount.value = null
    autoCaptionsExhausted.value = false
    waitStartedAtMs.value = Date.now()
  }

  return {
    words,
    cues,
    videoId,
    captured,
    wordCount,
    lineCount,
    perWord,
    captionTrackCount,
    autoCaptionsExhausted,
    waitStartedAtMs,
    noCaptionTracks,
    stillTrying,
    setTranscript,
    setCaptionTracks,
    markAutoCaptionsExhausted,
    reset,
  }
})
