<template>
  <!-- Rolling-subtitles Step 2 CONTAINER. Feeds the real transcript + playback clock
       into the presentational <SubtitleReel> and enforces the Option-A floor (hide the
       native caption line ONLY while we have a strip to draw).

       ANCHORING (SPIKE — caption-layer mount): the strip host is inserted INSIDE
       #movie_player, as a SIBLING right after YouTube's native caption container
       (.ytp-caption-window-container, resolved by the adapter). That container is a
       direct child of the player and lives in the player's CAPTION stacking layer:
       painted OVER the video (video container z-index 10) but UNDER the chrome
       controls and popup menus (bottom bar z-index 59, settings/quality/context
       popups z-index 2300). Our host takes a z-index in the gap (STRIP_CAPTION_Z=20),
       so the strip sits OVER the video and UNDER all native UI automatically — exactly
       like the native caption line — with no per-surface z-index juggling.

       WHY THIS DIDN'T FLASH-AND-VANISH like the earlier player-root attempt: that one
       (a) targeted the volatile player ROOT as last child and (b) re-attached with a
       laggy per-frame rAF poll, so a YouTube re-render left the node gone for a frame
       (visible flash). Here we (a) sit beside the STABLE caption container and (b)
       re-attach with a SYNCHRONOUS MutationObserver on the player: the instant YouTube
       removes our host, the observer callback re-inserts it in the SAME task, before
       the browser paints — no flash. (Verified live: YouTube did wipe the node once on
       an ad→content swap; the observer healed it with zero gap.)

       POSITIONING: none. The host is `position:absolute; inset:0` inside the player
       (which is position:relative), so it fills the player box like the native caption
       container and moves/scrolls/enters-fullscreen WITH the player natively. We no
       longer compute document coordinates, switch absolute/fixed for fullscreen, or
       hold a z-index just under the masthead — going under the masthead on scroll now
       comes for free (the strip is inside the player, which scrolls under the fixed
       masthead like native captions do). The ONLY player-driven metrics left are the
       responsive font size and the fullscreen inset (see applyStripMetrics).

       The strip is Teleported into the host; the host's shadow is seeded with our
       compiled CSS so styles stay isolated. -->
  <Teleport v-if="mountEl" :to="mountEl">
    <div v-if="active" :class="$style.host">
      <SubtitleReel
        ref="reelRef"
        :lines="lines"
        :current-index="currentIndex"
        :current-words="currentWords"
        :karaoke-index="karaokeIndex"
        :line-level="lineLevel"
        @update:off-live="offLive = $event"
        @update:hovered="emit('update:hovered', $event)"
        @seek="onLineSeek"
      />
      <!-- EXP-01 (AI shadowing): opens on the line the viewer just replayed. -->
      <ShadowingPanel
        :line="shadowLine"
        :track-lang="store.lang"
        @replay="replayShadowLine"
        @close="shadowLine = null"
      />
    </div>
  </Teleport>
  <!-- DW-71: while the transcript has not arrived on a video that DOES have caption
       tracks, shimmer a placeholder where the subtitles will be instead of telling the
       viewer "No subtitles here" — which, on such a video, is a lie that blames them for
       our failure. Teleported into the SAME strip host as the reel above (not a second
       host of its own), which is what gives it, for free, every placement rule the strip
       took a spike to get: painting under YouTube's controls and popup menus, riding the
       player through scroll and fullscreen, the responsive font metrics and the
       fullscreen inset, and the synchronous re-attach that survives YouTube wiping the
       node. `skeleton` and `active` are mutually exclusive by construction — they are
       derived from the same floor in strip-visibility.ts. -->
  <Teleport v-if="mountEl" :to="mountEl">
    <div v-if="skeleton" :class="$style.host">
      <SubtitleSkeleton />
    </div>
  </Teleport>
  <!-- Story 7.5 / UX-DR-03: the white control-bar pill acts on the WHOLE current line
       (distinct from the blue capture popup that acts on a picked fragment). These are
       INTERACTIVE controls, so they can't live in the passive caption layer (which sits
       UNDER YouTube's controls); they go in the bottom control bar via the shared
       useControlBarHost, rendering above the controls and following the bar's auto-hide.
       Shown while the strip is live; "back to now" goes accent-blue once the viewer has
       scrolled off the live line. Play-again replays the current line; loop repeats it. -->
  <Teleport v-if="ctrlMountEl && active && !captureOpen" :to="ctrlMountEl">
    <ControlBarPill
      :back-to-now-active="offLive"
      :loop-active="lineLoop.looping.value"
      @back-to-now="onBackToNow"
      @play-again="onPlayAgainLine"
      @loop="onLoopLine"
    />
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import SubtitleReel from './SubtitleReel.vue'
import SubtitleSkeleton from './SubtitleSkeleton.vue'
import ControlBarPill from './ControlBarPill.vue'
import type { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { useTranscriptStore } from '../../stores/transcript'
import ShadowingPanel from './ShadowingPanel.vue'
import { findSelectionStartMs } from '../../lib/capture/timedtext'
import { expandRangeToWords } from '../../lib/capture/expand-selection'
import { getSelectionWithin } from '../../lib/platform/shadow-selection'
import { useSelectionOverlay } from '../../lib/capture/use-selection-overlay'
import { resolveLoopEnd } from '../../lib/capture/loop-region'
import { useControlBarHost } from '../../lib/player-ui/use-control-bar-host'
import { useCaptionLayerHost } from '../../lib/player-ui/use-caption-layer-host'
import {
  showSkeleton,
  showStrip,
  type CaptionLayerFloor,
} from '../../lib/player-ui/strip-visibility'
import { useLoop } from '../../lib/player-ui/use-loop'
import type { SelectedPhrase } from '../../lib/capture/use-subtitle-capture'
import {
  FALLBACK_HEAD_START_SEC,
  STRIP_FONT_MIN_PX,
  STRIP_FONT_MAX_PX,
  STRIP_FONT_WIDTH_RATIO,
  STRIP_FS_SIDE_INSET_PCT,
} from '../../lib/tuning'
import { warmForTranslation } from '../../lib/warm-backend'
// Analytics (DD-32). Everything this file raises is `strip_line` — a whole CAPTION LINE
// replayed, which is a different act from replaying a phrase somebody chose to save.
// SRS §4.19 makes it a named surface for exactly that reason: folded in with the others it
// would silently inflate "people replay their saved phrases" with replays of text nobody
// saved. A drag-capture on the strip is NOT raised here — it travels to App.vue's
// `selectedPhrase` watcher, the one place all three capture paths meet and the one place
// `phrase_selected` is raised.
import { track } from '../../lib/analytics/track'

const props = withDefaults(
  defineProps<{
    // The CONCRETE YouTube adapter, not the platform-agnostic `VideoPlayerAdapter` (DD-39).
    // This component is YouTube-coupled by construction — it teleports into YouTube's own
    // caption layer and its control bar — and it reads two capabilities that live only on
    // the concrete class: `captionsEnabled()` below, and the four `useControlBarHost` needs
    // (`getVideo`, `landOnMoment`, `requestInPageNavigation`, `isMastheadRendered`). The
    // prop was the only part of this file pretending otherwise; widening the interface to
    // suit it is what DD-39 refuses.
    adapter: YouTubePlayerAdapter
    // True while a capture popup is open over the video (App.vue selectedPhrase). The
    // popup owns the interaction then — hide the whole-line control-bar pill and stop
    // its loop so the two loops never fight over seekTo (7.5 review S-2).
    captureOpen?: boolean
  }>(),
  { captureOpen: false },
)
const store = useTranscriptStore()

// `capture` (Step A): a phrase the viewer drag-selected on the strip, already
//   shaped like the MVP's SelectedPhrase — App.vue feeds it into the SAME
//   phrase-card / translate / save pipeline the native path uses.
// `update:hovered`: cursor entered/left the strip → App.vue pauses the video.
const emit = defineEmits<{
  capture: [SelectedPhrase]
  'update:hovered': [boolean]
  // A whole-line loop/replay is running → App suppresses hover-to-pause (redesign #1).
  'update:playbackActive': [boolean]
}>()

const reelRef = useTemplateRef<InstanceType<typeof SubtitleReel>>('reelRef')
const offLive = ref(false)

// Draw our own soft-blue rounded highlight over a drag-selection (the strip CSS makes the
// native ::selection transparent) AND hold the strip pointer-active while the selection is
// live. Self-contained — see use-selection-overlay; anchored to the reel's selectable zone.
useSelectionOverlay(() => reelRef.value?.zoneEl)

// --- Strip host (SPIKE — mounted into the player's CAPTION LAYER) --------------
// A shadow host that carries the strip, inserted INSIDE #movie_player as a sibling
// of the native caption container (adapter.getCaptionLayerAnchor()). It takes a
// z-index in the caption-layer gap: above the video (z-index 10), below every chrome
// control (bottom bar 59) and popup menu (settings/quality/context 2300). So the
// strip paints over the video and under all native UI automatically — like the native
// caption line — and rides the player into fullscreen because the layer is INSIDE it.
// The main say-again-ui host (popup / sidebar) stays body-level at 9997, unchanged.
const STRIP_CAPTION_Z = 20
// The caption-layer host that carries the strip (created inside #movie_player, kept attached
// across YouTube's re-renders, torn down on unmount) is owned by the SHARED useCaptionLayerHost
// — the capture popup / banner (App.vue) use the very same composable. We insert AFTER the
// native caption container (getCaptionLayerAnchor) so the strip mirrors the native caption
// layer. `stripHostRef` is the host element; the responsive font/inset metrics are published
// on it below (applyStripMetrics).
const { mountEl, hostEl: stripHostRef } = useCaptionLayerHost(props.adapter, {
  zIndex: STRIP_CAPTION_Z,
  attr: 'data-sayagain-strip',
  anchor: () => props.adapter.getCaptionLayerAnchor(),
})

// --- Control-bar pill host (whole-line controls, INSIDE YouTube's control row) --
// The white control-bar pill (back-to-now / play-again / loop, acting on the WHOLE
// current line — Story 7.5, UX-DR-03) must be CLICKABLE, so it can't live in the
// caption-layer strip host (which sits UNDER the controls at z 20). It goes in the
// bottom control bar via the SHARED useControlBarHost — the same composable the Cards
// button uses (Story 5.2) — which handles the shadow host, copied CSS (with the #6
// retry), synchronous re-attach, and responsive wide/narrow placement (top-left corner
// on a narrow player). Replaces the bespoke ctrl host this component used to hand-roll.
// narrowCorner:'right' so the subtitle pill floats to the player's TOP-RIGHT on a narrow
// player, opposite the Cards button (top-left) — otherwise the two hosts overlap.
const { mountEl: ctrlMountEl } = useControlBarHost(props.adapter, { narrowCorner: 'right', label: 'pill' })

// --- Responsive subtitle sizing -----------------------------------------------
// The current (live) line font grows with the PLAYER WIDTH, clamped so it is never
// tiny or huge. Computed on the SAME layout-change path as positioning (resize /
// theater / fullscreen / video-swap), never per frame, and published as the CSS
// custom property `--sa-strip-font` on the strip host — SubtitleReel derives the
// current line, neighbours, padding, gap and word-pill spacing from it, so the whole
// strip scales as one block. The floor, ceiling and ratio are tuned in
// lib/tuning.ts (§2).
function currentLineFontPx(playerWidth: number): number {
  return Math.max(STRIP_FONT_MIN_PX, Math.min(STRIP_FONT_MAX_PX, playerWidth * STRIP_FONT_WIDTH_RATIO))
}

// FULLSCREEN horizontal inset: published as `--sa-strip-inset` on the strip host, and
// the subzone reads it. How far it insets is tuned in lib/tuning.ts (§2).

// --- Metrics ResizeObserver ---------------------------------------------------
// The host lifecycle (create / re-attach / teardown) is owned by useCaptionLayerHost. Here
// we only keep a ResizeObserver pointed at the CURRENT player so the strip's responsive
// metrics (font + fullscreen inset) recompute when the player resizes (window / theater /
// fullscreen / video swap). Re-pointed if YouTube swaps the player element.
let ro: ResizeObserver | null = null
let metricsPlayer: Element | null = null
function observeMetrics(player: Element) {
  if (metricsPlayer === player) return
  metricsPlayer = player
  ro?.disconnect()
  ro = new ResizeObserver(() => applyStripMetrics())
  ro.observe(player)
}

// --- Player-driven metrics (font + fullscreen inset only) ---------------------
// The strip no longer needs positioning, but it still scales with the player: the
// responsive current-line font (from player width) and the fullscreen side inset.
// Both are published as CSS custom properties on the host and consumed by the reel.
// Called on player resize (ResizeObserver: window resize / theater / fullscreen /
// video swap), on fullscreenchange, and from the clock tick while a player is present.
function applyStripMetrics() {
  const host = stripHostRef.value
  if (!host) return
  const player = props.adapter.getPlayerRoot()
  if (!player) return
  const width = player.getBoundingClientRect().width
  if (width <= 0) return
  const fullscreen = !!document.fullscreenElement
  // Responsive text: size the whole strip from the player width. SubtitleReel reads
  // --sa-strip-font (current line, neighbours, gaps, pill padding all derive from it).
  host.style.setProperty('--sa-strip-font', `${currentLineFontPx(width)}px`)
  // Fullscreen: inset the subzone symmetrically so it narrows + centres, clearing the
  // fullscreen side controls (like/dislike/comment/share). Windowed: 0 (full width).
  host.style.setProperty('--sa-strip-inset', fullscreen ? `${STRIP_FS_SIDE_INSET_PCT}%` : '0px')
}

// --- Live playback clock + floor inputs (rAF) ---------------------------------
// One rAF drives the karaoke clock and the floor's inputs (video id, native-caption
// suppression, player presence) and refreshes the strip's responsive metrics. It NO LONGER
// positions the strip (event-driven: resize / RO / fullscreenchange) NOR keeps the host
// attached (useCaptionLayerHost owns that on its own rAF + MutationObserver).
const tMs = ref(0)
const hasPlayer = ref(false)
// The video on screen RIGHT NOW (cheap URL parse via the adapter). Read every
// frame so that the instant an SPA navigation changes the URL, the floor below
// stops matching the old transcript and un-hides native — before the new
// transcript arrives (feasibility §4.8: never the previous video's text).
const currentVideoId = ref('')
// True while YouTube is hiding/moving its OWN caption line right now (Step 4
// fullscreen slice): the fullscreen "scroll up for recommendations" panel is up
// and YouTube gets its captions out of the way. Read every frame so the floor
// below reacts the instant the panel slides in or out. Off-fullscreen the
// adapter short-circuits this to false, so windowed behavior is untouched.
const nativeSuppressed = ref(false)
// Three extra suppression inputs for the floor (read every frame — each is a
// cheap DOM read behind the adapter):
//   • adPlaying   — a YouTube ad is on screen; its <video>/timedtext are the ad's,
//                   not our captured content, so we must not draw our strip.
//   • miniplayer  — the player is pinned to the corner mini-player; our full-width
//                   strip has no place there.
//   • live        — a live stream, whose transcript is incremental/absent, so a
//                   static-cue strip would be stale/wrong/empty; keep native.
// The instant any flips true the `active` floor drops the strip and the watcher
// restores native captions; the strip resumes when they all clear again.
const adPlaying = ref(false)
const miniplayer = ref(false)
const live = ref(false)
// The user's caption intent, read from the native CC toggle every frame. Our strip
// hides the native line and draws its own, so it must honor the native "turn subtitles
// off" button — when captions go off we drop the strip too, otherwise it keeps
// rendering and the subtitles never actually turn off. Auto-enable (Variant 1) turns
// captions ON per video on mount, so this starts true; pressing the button off flips it.
const captionsOn = ref(true)
// Wall clock, read on the same frame as everything above, so the DW-71 skeleton's
// appearance delay expires by itself. `tMs` cannot serve here — it is the PLAYBACK
// clock, which stands still through an ad or a pause, exactly the moments a waiting
// video spends its first seconds in. Reading it per frame rather than arming a timeout
// is what keeps the delay free of anything to cancel on unmount or on a navigation.
const nowMs = ref(Date.now())

let raf = 0
function tick() {
  tMs.value = props.adapter.getCurrentTime() * 1000
  nowMs.value = Date.now()
  currentVideoId.value = props.adapter.getCurrentVideoId()
  nativeSuppressed.value = props.adapter.nativeCaptionsSuppressed()
  adPlaying.value = props.adapter.isAdPlaying()
  miniplayer.value = props.adapter.isMiniplayer()
  live.value = props.adapter.isLive()
  captionsOn.value = props.adapter.captionsEnabled()
  const root = props.adapter.getPlayerRoot()
  if (root) {
    const r = root.getBoundingClientRect()
    hasPlayer.value = r.width > 0 && r.height > 0
    if (hasPlayer.value) {
      // The strip host itself is created + kept attached by useCaptionLayerHost. Here we
      // only keep the metrics ResizeObserver on the current player and refresh the strip's
      // responsive font/inset. The control-bar pill host is owned by useControlBarHost.
      observeMetrics(root)
      applyStripMetrics()
    }
  } else {
    hasPlayer.value = false
  }
  raf = requestAnimationFrame(tick)
}

// --- Option-A floor (feasibility §2, the "never worse than today" gate) -------
// The floor's TERMS and the reasoning behind each one now live in
// lib/player-ui/strip-visibility.ts, because since DW-71 two surfaces share them —
// the real strip and the shimmering skeleton that stands in for it. A restated copy
// of a suppression list is a copy that goes stale, and the failure that buys is a
// skeleton shimmering over an ad while the strip correctly yields. Here we only
// gather the per-frame inputs; the module decides.
//
// NOTE (unchanged, and worth keeping here where the mount lives): there is no
// "header-overlap" term and no "player-menu" term. The strip lives INSIDE the player
// now, so it scrolls under YouTube's masthead natively, and it sits at a z-index below
// the chrome controls and popup menus (settings / quality / context, z-index 2300), so
// those paint over it and take their own clicks. Yielding to native while a menu was
// open only added a "strip → native" flicker, so that stopgap is gone.
const floor = computed<CaptionLayerFloor>(() => ({
  hasPlayer: hasPlayer.value,
  nativeSuppressed: nativeSuppressed.value,
  adPlaying: adPlaying.value,
  miniplayer: miniplayer.value,
  live: live.value,
  captionsOn: captionsOn.value,
}))

// The data half of the floor: we hold words AND they belong to the video on screen
// NOW. False right after an SPA navigation (videoId mismatch until the new transcript
// lands), on a json3 miss or cache-serve, on an XML body that parsed empty, on a video
// with no captions, and under the dev force-miss switch.
const transcriptReady = computed(
  () => store.captured && store.videoId !== '' && store.videoId === currentVideoId.value,
)

const active = computed(() => showStrip(floor.value, transcriptReady.value))

// DW-71: the placeholder shown INSTEAD of the strip while a transcript may still
// land. `store.stillTrying` is the honesty term — the server has NOT positively said
// this video is captionless and the auto-enable attempts have not run out — and it is
// defined once, in the transcript store, because the plain "No subtitles here" notice
// in App.vue is held back by the very same value. Two surfaces, one condition, so they
// can never both be on screen. Note that "we have not been told yet" shimmers: see the
// store for why the two ways of being wrong are not worth the same.
//
// The fourth term is how long THIS video has been waiting (the store restarts the mark
// on every reset, i.e. on every SPA navigation). Under SKELETON_DELAY_MS we draw nothing
// at all — see that constant in lib/tuning.ts (§2) for why a flash is worse than silence.
// It only ever removes a skeleton, so the suppression floor above is untouched by it —
// and the plain "No subtitles here" notice is untouched too, since it is gated on
// `stillTrying` alone (App.vue) and already carries its own settle delay; stacking a
// second one under it would only make the truth arrive later.
const skeleton = computed(() =>
  showSkeleton(
    floor.value,
    transcriptReady.value,
    store.stillTrying,
    nowMs.value - store.waitStartedAtMs,
  ),
)

// Per-word karaoke only exists for ASR captions; manual captions are line-level.
const lineLevel = computed(() => !store.perWord)

// --- Line (cue) selection -----------------------------------------------------
const lines = computed(() => store.cues.map((c) => c.text))
const cueStarts = computed(() => store.cues.map((c) => c.startMs))

/** Last index whose start time is at/just-before `t`; -1 if `t` precedes all. O(log n). */
function lastStartLE(starts: number[], t: number): number {
  let lo = 0
  let hi = starts.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] <= t) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

// The live line: the cue whose time range contains the playback clock. Clamp to 0
// so before the first cue starts we simply sit on line 0 (no negative index).
// While a whole-line loop OR replay runs, PIN to the played cue (loopLineIndex) so the
// strip holds that line — karaoke animating within it and resting on its last word during
// the gap — instead of jumping to the next line the instant the clock reaches the segment
// end. Set on every line loop/replay start, released the moment playback ends (see the
// lineLoop.active watch below).
const currentIndex = computed(() => {
  if (!store.cues.length) return 0
  if (loopLineIndex.value !== null) return loopLineIndex.value
  return Math.max(0, lastStartLE(cueStarts.value, tMs.value))
})

const currentCue = computed(() => store.cues[currentIndex.value])
// Prefer the display form (real case + punctuation) so the live karaoke line reads the
// same as the surrounding history lines; fall back to the normalized token if a word
// carries no `disp` (e.g. line-level manual captions parsed the old way).
const currentWords = computed(() => currentCue.value?.words.map((w) => w.disp ?? w.w) ?? [])

// Which word of the current line is being spoken now. Search the cue's own words
// by their spoken start; small per-cue array, so a plain scan is fine. For
// line-level transcripts every word shares the cue start, so this is meaningless
// there — the reel ignores it (lineLevel) and just draws the sharp current line.
const karaokeIndex = computed(() => {
  if (lineLevel.value) return -1
  const words = currentCue.value?.words
  if (!words || !words.length) return -1
  let ans = -1
  for (let i = 0; i < words.length; i++) {
    if (words[i].startMs <= tMs.value) ans = i
    else break
  }
  return ans
})

// --- Native-line hiding + skip-ahead pill hiding (only while the strip is live) ---
// While our strip is showing we (1) hide YouTube's native caption line (we draw in its
// place) and (2) hide YouTube's bottom-right "Skip ahead" / suggested-action pill,
// which overlaps our area. Both restore the instant the strip goes off.
// Native caption line: hide EXACTLY while the strip is drawn — it must reappear the
// instant the strip yields (ad, miniplayer, recs panel, live) so the viewer is never
// left with no captions at all. Also latch `strippedThisVideo` the first time the
// strip draws — it drives the sticky pill-hide below.
const strippedThisVideo = ref(false)
watch(
  active,
  (on) => {
    props.adapter.setNativeCaptionsHidden(on)
    if (on) strippedThisVideo.value = true
    // When the strip stops drawing (ad / CC off / recs panel / video swap) while the cursor
    // was over it, Vue removes the reel WITHOUT firing mouseleave — so the parent's
    // `stripHovered` would stay true and hold the video paused forever. Clear it explicitly.
    if (!on) emit('update:hovered', false)
  },
  { immediate: false },
)

// DW-68 — boot the backend now, while the learner is still just watching. The strip
// drawing means capture (and therefore a `POST /translate`) is possible on this video, and
// it happens seconds before any possible click, which is the only lead time this flow has:
// nothing at all happens before the first phrase is captured. Kept as its own watcher
// rather than folded into the one above because it is a different kind of act — that one
// rearranges YouTube's DOM, this one touches the network — and a reader asking "what makes
// us call the backend from the strip?" should find one answer, not a clause.
//
// A `watch` fires on TRANSITIONS of `active` only, never on every recomputation, and every
// suppression term (ad, mini-player, live, captions off, no player, transcript/video
// mismatch) is already inside `active` — so an ad rolling never warms anything. The
// per-video latch lives in warm-backend.ts; see there for why it is per-video and not
// per-document.
watch(active, (on) => warmForTranslation(on, currentVideoId.value), { immediate: false })

// The skip-ahead ("Posunout dopředu" / suggested-action) pill hides on a STICKY rule
// rather than tracking `active` directly. YouTube pops this pill on its own schedule
// and auto-hides it; our `active` blinks false at moments the strip merely yields — a
// menu opens, the fullscreen recs panel slides up, the viewer scrolls off the live
// line, or the first couple seconds before the transcript lands. If the pill happened
// to appear during one of those blinks, the old hide rule was momentarily gone and it
// flashed through ("appears and disappears on its own"). So: once the strip has drawn
// at least once THIS video, keep the pill hidden and only restore it when our content
// genuinely isn't showing — during an ad or the mini-player. (SPA nav unmounts this
// component, whose teardown restores the pill, then a fresh mount starts with
// strippedThisVideo=false — so a transcript-less next video keeps YouTube's own pill.)
const skipAheadHidden = computed(
  () =>
    strippedThisVideo.value && !adPlaying.value && !miniplayer.value && captionsOn.value,
)
watch(skipAheadHidden, (on) => props.adapter.setSkipAheadHidden(on), { immediate: false })

function onBackToNow() {
  reelRef.value?.backToNow()
}

// A drag-select short enough to grab only part of a word can be BELOW the browser's
// drag threshold, so the browser still fires a `click` after it (the "suppress the click
// after a drag" heuristic only kicks in past a few pixels). That stray click would
// seek+play the video the instant the capture card opens — the #3 "video starts when the
// card appears" bug. So a mouseup that produced a capture arms this flag, and the seek
// from the click that immediately follows is swallowed. It's reset at the top of every
// mouseup, so a genuine plain-click seek is never blocked.
let captureSuppressedSeek = false

// Story 7.4 + redesign #4: clicking a strip line REPLAYS that line once, then leaves the
// video paused at its end — the user decides when to continue or what to apply to the
// now-current line. The reel emits the line index; map it to the cue's start time.
function onLineSeek(index: number) {
  if (captureSuppressedSeek) {
    // This click is the tail of a drag-capture — don't seek/play; the card just opened.
    captureSuppressedSeek = false
    return
  }
  const startMs = cueStarts.value[index]
  if (startMs === undefined) return
  const s = startMs / 1000
  // Pin the display to the line we're replaying (released when the replay ends). Only on a
  // successful start — a failed seek (no video) leaves nothing playing, so leave no pin.
  if (lineLoop.replay(s, resolveLoopEnd({ cueStartsMs: cueStarts.value, startSec: s }))) {
    loopLineIndex.value = index
    // SRS §4.19 (`phrase_replayed`) — clicking a line in the strip replays that whole line. Counted on the
    // successful start only: a click that found no player replayed nothing.
    track('phrase_replayed', { surface: 'strip_line' })
    // EXP-01: the replay IS the invitation to shadow — the line was just spoken, so the
    // panel opens on the same line with the microphone one click away. Only on a
    // successful replay: offering "repeat what you just heard" after nothing played is
    // an invitation to repeat silence.
    shadowIndex.value = index
  } else {
    loopLineIndex.value = null
  }
}

// EXP-01 (AI shadowing) — the line the shadowing panel is currently offering, and the
// re-listen button, which replays exactly that line rather than whatever is live now.
const shadowIndex = ref<number | null>(null)
const shadowLine = computed({
  get: () => (shadowIndex.value === null ? null : (lines.value[shadowIndex.value] ?? null)),
  set: (v) => {
    if (v === null) shadowIndex.value = null
  },
})

function replayShadowLine() {
  if (shadowIndex.value !== null) onLineSeek(shadowIndex.value)
}

// A new video is a new transcript: an open panel would otherwise hold a line that no
// longer exists in `lines`, or — worse — the text at the same index in the new video.
watch(currentVideoId, () => {
  shadowIndex.value = null
})

// Story 7.5: the control-bar pill acts on the WHOLE current line. Its start is the live
// cue's start; the end is the next cue's start (resolveLoopEnd, whole-line mode), or a fixed
// span at the last cue / captionless. Uses the SHARED useLoop composable (same as the capture
// popup's fragment loop). Play again = replay-once-then-pause (#2); Loop = continuous repeat.
const lineLoop = useLoop(props.adapter)
// While a whole-line LOOP or REPLAY runs we PIN the displayed line to the played cue (see
// currentIndex). useLoop's END_GUARD already stops the clock just before the next cue start,
// so in normal playback the derived line stays put on its own; the pin is belt-and-suspenders
// against a dropped-frame rAF overshoot (the clock sailing past the guard for a frame before
// tick fires), which would otherwise flash the next line. It is applied UNIFORMLY to loops
// and replays (not loops only) so both get the same protection — a replay is just as exposed
// to a one-frame overshoot as a loop. Null when nothing is playing; the single point of
// RELEASE is the active watch below (fires when replay ends / loop stops / strip yields).
const loopLineIndex = ref<number | null>(null)
watch(lineLoop.active, (on) => {
  emit('update:playbackActive', on)
  // Playback ended (replay finished, loop stopped, or the strip yielded → stop()) — drop the
  // display pin so the live line follows the clock again. Every pin release funnels here.
  if (!on) loopLineIndex.value = null
})
function currentCueStartSec(): number | undefined {
  const startMs = cueStarts.value[currentIndex.value]
  return startMs === undefined ? undefined : startMs / 1000
}
function onPlayAgainLine() {
  const idx = currentIndex.value
  const s = currentCueStartSec()
  if (s === undefined) return
  // Pin the display to the current line for the replay (released when it ends via the active
  // watch); only on a successful start.
  if (lineLoop.replay(s, resolveLoopEnd({ cueStartsMs: cueStarts.value, startSec: s }))) {
    loopLineIndex.value = idx
    // SRS §4.19 (`phrase_replayed`) — the control-bar pill's "Play again", acting on the whole current line.
    track('phrase_replayed', { surface: 'strip_line' })
  } else {
    loopLineIndex.value = null
  }
}
function onLoopLine() {
  const idx = currentIndex.value
  const s = currentCueStartSec()
  if (s === undefined) return
  if (lineLoop.looping.value) {
    // Turning the loop off resumes playback so the video continues (redesign #3). The active
    // watch releases the pin.
    lineLoop.stop({ resume: true })
  } else {
    // Pin the display to this line for the whole loop, so the karaoke animates within it
    // and rests on its last word during the gap — no jump to the next line.
    if (lineLoop.loop(s, resolveLoopEnd({ cueStartsMs: cueStarts.value, startSec: s }))) {
      loopLineIndex.value = idx
      // SRS §4.19 (`phrase_replayed`) — only the press that STARTS a loop. The branch above turns one off and
      // resumes the video, which is the opposite gesture; counting both would report
      // twice as many loops as happened.
      track('phrase_replayed', { surface: 'strip_line' })
    } else {
      loopLineIndex.value = null
    }
  }
}

// Stop the whole-line loop whenever the pill is no longer shown — the strip yields
// (ad / miniplayer / live / captions off / video change → active false) or a capture
// popup opens (captureOpen). Otherwise useLoop's rAF would keep re-seeking to the frozen
// line start with no visible control to stop it (7.5 review S-1 + S-2). Mirrors App.vue's
// stopLoop-on-selection-change guard for the fragment loop.
watch(
  () => active.value && !props.captureOpen,
  (pillVisible) => {
    // stop() drops lineLoop.active, and the active watch releases the display pin — no need
    // to null it here too (single release point, see currentIndex).
    if (!pillVisible) lineLoop.stop()
  },
)

// --- Capture from OUR strip (Step A) ------------------------------------------
// The strip replaces (and hides) YouTube's native caption line, so the MVP gesture
// of selecting the native text can't reach it anymore. We reconnect capture to our
// own rendered lines: a text drag-selection becomes a phrase + a precise timestamp,
// emitted up as a SelectedPhrase so App.vue's EXISTING phrase-card / translate /
// save / replay pipeline handles it (nothing about storage or translation is rebuilt
// here).
//
// Click-vs-select split: a plain click leaves the selection collapsed → no capture,
// and SubtitleReel.onLineClick browses/seeks as before; a drag produces a non-empty
// selection → capture. The browser suppresses the click that would follow a
// drag-select, so the two gestures never both fire.
//
// The selection lives INSIDE our shadow root, and how a document-level read sees into
// a shadow tree is the one thing the two engines answer differently — so it is read
// through `getSelectionWithin`, the ONE home for that divergence
// (lib/platform/shadow-selection.ts, DD-33). The expression that used to stand here,
// `root.getSelection?.() ?? window.getSelection()`, was written out in three separate
// files and was correct on both engines only by accident; the seam VERIFIES that what
// it hands back is really anchored in this root, so an engine that changes its mind
// costs no capture rather than a phrase read out of the wrong nodes.
//
// This also keeps the two capture paths from colliding: the native mouseup handler
// finds an empty document selection here.

// Precise replay time for the selection. Prefer the spoken start of the selected
// phrase's FIRST word (ASR per-word times — more precise than the MVP's line-level
// timing); fall back to the current cue's start (line-level / manual captions), then
// to a hair before now (mirrors the MVP FALLBACK_HEAD_START).
function selectedTimestampSec(text: string): number {
  const ms = findSelectionStartMs(store.words, text, tMs.value)
  if (ms !== undefined) return ms / 1000
  const cueStart = cueStarts.value[currentIndex.value]
  if (cueStart !== undefined) return cueStart / 1000
  return Math.max(0, props.adapter.getCurrentTime() - FALLBACK_HEAD_START_SEC)
}

function onDocMouseUp() {
  // Fresh mouseup: assume a plain click (which SHOULD seek) until we learn otherwise.
  captureSuppressedSeek = false
  const zone = reelRef.value?.zoneEl as HTMLElement | null | undefined
  if (!zone) return
  // The seam narrows to "somewhere in this shadow root"; the `zone.contains` guard
  // below still narrows to "inside the strip itself", which is a stricter question
  // the seam's fixed signature cannot ask.
  const sel = getSelectionWithin(zone.getRootNode() as ShadowRoot | Document)
  if (!sel || sel.isCollapsed) return
  const range = sel.getRangeAt(0)
  // Only selections that actually live inside our strip become captures.
  if (!zone.contains(range.commonAncestorContainer)) return
  // Snap a partial-word drag out to whole words (redesign fix), then read the expanded
  // text + geometry. Collapse any run of whitespace (incl. the line-boundary space and
  // newlines from a two-line selection) to single spaces so the phrase, translation and
  // per-word timing match are clean.
  expandRangeToWords(range)
  const text = range.toString().replace(/\s+/g, ' ').trim()
  if (!text) return
  const rect = range.getBoundingClientRect()
  // A capture happened → swallow the stray click's seek that a short drag may still fire.
  captureSuppressedSeek = true
  emit('capture', {
    text,
    timestamp: selectedTimestampSec(text),
    x: rect.left + rect.width / 2,
    y: rect.top,
  })
  // CLEAR the native selection now the phrase is captured into the card. Otherwise the
  // highlight lingers in the strip and, as the strip re-renders during playback (Play
  // again / karaoke advancing), the live selection drifts onto other words AND the next
  // document mouseup (e.g. clicking Play again) re-reads it and re-captures the wrong line
  // (redesign selection-glitch fix). The card itself now shows what was captured.
  sel.removeAllRanges()
}

// Recompute font/inset on fullscreen enter/exit. (The ResizeObserver on the player
// already covers window resize / theater / video swap, since those resize the player
// box; fullscreenchange is kept because the inset depends on the fullscreen STATE,
// and to update the moment fullscreen flips even if the resize fires a beat later.)
function onRelayout() {
  applyStripMetrics()
}

onMounted(() => {
  raf = requestAnimationFrame(tick)
  // Document-level (not on the strip element) so a drag that releases just off the
  // strip still resolves — matching how the MVP native capture listens on document.
  document.addEventListener('mouseup', onDocMouseUp)
  document.addEventListener('fullscreenchange', onRelayout)
})

onBeforeUnmount(() => {
  document.removeEventListener('mouseup', onDocMouseUp)
  document.removeEventListener('fullscreenchange', onRelayout)
  if (raf) cancelAnimationFrame(raf)
  ro?.disconnect()
  ro = null
  metricsPlayer = null
  // Drop any lingering hover claim so an unmount-while-hovered can't strand the video paused.
  emit('update:hovered', false)
  // Always restore the native line AND the skip-ahead pill on teardown (SPA nav /
  // unmount), so we never leave YouTube altered with no strip of ours in its place.
  props.adapter.setNativeCaptionsHidden(false)
  props.adapter.setSkipAheadHidden(false)
  // The caption-layer strip host is removed by useCaptionLayerHost (onScopeDispose), as is
  // the control-bar pill host by useControlBarHost — nothing to tear down here.
})
</script>

<style module>
.host {
  /* Fills the strip host, which is itself `position:absolute; inset:0` inside the
     player (caption-layer mount), so this simply covers the player box. The reel's
     own caption zone re-enables pointer events; everything else stays click-through. */
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}
</style>
