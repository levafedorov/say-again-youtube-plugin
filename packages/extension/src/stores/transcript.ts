import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { TranscriptWord, TranscriptCue } from '../lib/capture/timedtext'
import {
  MAX_TRANSCRIPT_CUES,
  MAX_TRANSCRIPT_WORDS,
  PER_WORD_TIMING_RATIO,
} from '../lib/tuning'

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
//
// Story 7.2 (history-buffer cap / ≤50 MB NFR): the caps on how much transcript we hold
// for one video, and the bar for calling a track per-word, are tuned in
// lib/tuning.ts (§5).

export const useTranscriptStore = defineStore('transcript', () => {
  const words = ref<TranscriptWord[]>([])
  const cues = ref<TranscriptCue[]>([])
  // EXP-01 (AI shadowing): the language of the track these cues came from, as the
  // timedtext request named it ('' when it did not). It decides what the speech
  // recogniser listens for — the viewer is repeating THIS text, so the language is not
  // a preference to be asked about.
  const lang = ref('')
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
  // lib/tuning.ts §2): the transcript usually lands in a couple of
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
  // A plain "words > cues" test wrongly reads a multi-word block as per-word, so instead
  // count DISTINCT word start times and compare the fraction against the bar
  // (PER_WORD_TIMING_RATIO — see lib/tuning.ts §5 for why that number).
  const perWord = computed(() => {
    const w = words.value
    if (w.length === 0 || cues.value.length === 0) return false
    const distinctStarts = new Set(w.map((x) => x.startMs)).size
    return distinctStarts >= w.length * PER_WORD_TIMING_RATIO
  })

  // Accept a transcript ONLY for the video this store is currently waiting on — the same
  // tag-match discipline setCaptionTracks and markAutoCaptionsExhausted below already
  // apply, and for a sharper reason than a late reply from the page we just left.
  //
  // WHAT ARRIVES HERE THAT IS NOT OURS, measured rather than imagined (2026-08-14, the
  // real extension against live youtube.com): while a watch page was playing
  // `dQw4w9WgXcQ`, YouTube's own player fetched
  // `/api/timedtext?v=rzO81StoLZM&lang=cs&tlang=en&fmt=json3` — the caption track of the
  // AD it was about to show ("S novým Jarem je mytí účinnější"), a different video
  // entirely, fetched in the same document by the same player, on the same wire. The
  // sniffer tags it correctly with the AD's id and hands it over; before this guard the
  // store simply took it, and `videoId` then named a video the viewer was not watching.
  // The strip's readiness test (RollingSubtitles: captured && videoId !== '' && videoId
  // === the video on screen) went false, the DW-71 skeleton took the strip's place, and
  // NOTHING repaired it — the words were still there, so no retry, no exhaustion, no
  // notice: just a shimmer over a video whose transcript we were holding all along.
  // That is the 1.2.1 defect in the prod report.
  //
  // THREE STATES, NOT TWO. "We do not know which video yet" is not "this is a different
  // video", and collapsing them is how a naive guard breaks the product the other way:
  // App.vue mounts with `reset(adapter.getCurrentVideoId())`, which is '' when the URL
  // has not answered, and a strict equality test would then reject the FIRST real
  // transcript for ever and the strip would never appear at all.
  //   • an arriving transcript with NO video id is dropped — `videoId` is never SET to
  //     '' by an arrival, because '' is reserved for "not known yet" and an arrival
  //     claiming it would put the store back into a state it has already left;
  //   • while `videoId` is '' we do not know, so we adopt what arrives;
  //   • otherwise it must match, or it belongs to something else and is dropped.
  //
  // Deliberately HERE and not in the feeder or the sniffer. The sniffer is MAIN-world
  // page code that survives an extension update (see timedtext-sniffer.content.ts), so a
  // rule placed there would not reach an already-open tab; and the isolated side is the
  // only one that knows which video the app is mounted on. One boundary, next to the two
  // guards that already state the same rule.
  function setTranscript(next: {
    videoId: string
    words: TranscriptWord[]
    cues: TranscriptCue[]
    lang?: string
  }) {
    if (next.videoId === '') return
    if (videoId.value !== '' && next.videoId !== videoId.value) return
    videoId.value = next.videoId
    // Cap defensively (7.2): a normal video is under the limit so this is a no-op and
    // the full transcript is kept; only a pathological multi-hour track is trimmed.
    words.value =
      next.words.length > MAX_TRANSCRIPT_WORDS
        ? next.words.slice(0, MAX_TRANSCRIPT_WORDS)
        : next.words
    cues.value =
      next.cues.length > MAX_TRANSCRIPT_CUES
        ? next.cues.slice(0, MAX_TRANSCRIPT_CUES)
        : next.cues
    // Only overwrite when the new body actually named a language: a later body for the
    // same video that omits it must not erase what an earlier one told us.
    if (next.lang) lang.value = next.lang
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
    lang.value = ''
    captionTrackCount.value = null
    autoCaptionsExhausted.value = false
    waitStartedAtMs.value = Date.now()
  }

  return {
    words,
    cues,
    lang,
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
