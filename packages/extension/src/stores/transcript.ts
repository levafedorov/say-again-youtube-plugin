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

  // Drop the previous video's data. `nextVideoId` marks which video we are now
  // waiting on (words stay empty → captured false → native captions visible) so a
  // late/stale reply for a DIFFERENT video can't be mistaken for the current one.
  function reset(nextVideoId = '') {
    videoId.value = nextVideoId
    words.value = []
    cues.value = []
  }

  return { words, cues, videoId, captured, wordCount, lineCount, perWord, setTranscript, reset }
})
