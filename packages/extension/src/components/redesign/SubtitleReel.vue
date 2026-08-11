<template>
  <!-- Rolling subtitle strip that REPLACES the native caption line.
       PRESENTATIONAL ONLY: the live line, the word list, and the karaoke index
       are all passed in as props. Step 2 wires the REAL transcript + playback
       clock through the RollingSubtitles container; the dev Preview page feeds
       the same props from a fake loop. This component owns only the LOOK and the
       scroll/click/back-to-now interaction. -->
  <div ref="zoneEl" :class="$style.subzone">
    <!-- 5.1 review finding #1: interaction (wheel-scroll, hover-to-pause, select/click)
         lives on the reel + its text lines, NOT the whole subzone band. The band itself
         is pointer-events:none so clicks on its empty areas (gaps between lines, side
         margins, the space above/below the text) fall through to the video — so
         click-to-pause and double-click-to-fullscreen keep working over the caption
         area. Because only the .line text is hittable, moving the cursor across the small
         gaps BETWEEN lines briefly leaves the reel — but hover-to-pause debounces the
         RESUME (use-hover-to-pause), so the video doesn't stutter-resume while gliding. -->
    <div
      ref="reelEl"
      :class="[$style.reel, positioned ? undefined : $style.noAnim]"
      :style="{ transform: `translateY(${offsetY}px)` }"
      @wheel.prevent.stop="onWheel"
      @mouseenter="emit('update:hovered', true)"
      @mouseleave="emit('update:hovered', false)"
    >
      <!-- A REAL space text node ({{ ' ' }}) follows each LINE span too, so a
           drag-selection that spans two lines keeps a space at the line boundary —
           shadow getSelection().toString() concatenates text nodes verbatim, so
           without it the last word of one line glues to the first of the next
           ("coupleof"), corrupting the saved phrase, the translation, AND the
           per-word timing match. The reel is display:flex column, and a
           whitespace-only run between flex items generates NO flex item, so this
           adds nothing visible. -->
      <template v-for="(line, i) in lines" :key="i"><span
        :class="[$style.line, i === currentIndex ? $style.cur : $style.other]"
        :style="i === currentIndex ? undefined : { color: dimTextColor(i) }"
        @click="onLineClick(i)"
      ><!-- Live line: per-word karaoke when we have real per-word times (ASR);
             otherwise the whole line is simply the sharp current line. A REAL space
             text node ({{ ' ' }}) follows each word pill so a drag-selection across
             words keeps the spaces (same reason as the per-line space above). The
             visible pill gap is still the pills' own padding; the space collapses. --><template
          v-if="i === currentIndex && !lineLevel"
        ><template v-for="(word, wi) in currentWords" :key="wi"><span
            :class="[$style.kw, wi === karaokeIndex ? $style.on : undefined]"
          >{{ word }}</span>{{ ' ' }}</template></template><template v-else>{{ line }}</template></span>{{ ' ' }}</template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    /** Readable text of every cue/line in the transcript (history + upcoming). */
    lines: string[]
    /** Index into `lines` of the LIVE line — advances with playback (Step 2). */
    currentIndex: number
    /** Words of the current line, in order, for per-word karaoke rendering. */
    currentWords: string[]
    /** Index into `currentWords` of the word being spoken now; -1 = none. */
    karaokeIndex: number
    /**
     * True when the transcript is line-level only (manual captions): we cannot
     * highlight a single word, so the live line is drawn plain-but-sharp and the
     * "highlight" degrades to the whole line (feasibility §3 ceiling / Option B).
     */
    lineLevel?: boolean
  }>(),
  { lineLevel: false },
)

// `offLive` tells the parent the moment the viewer scrolls off the (moving) live
// line, so a "back to now" affordance can light up (UX risk 2.2).
// `update:offLive` → a "back to now" affordance can light up (UX risk 2.2).
// `update:hovered` (Step A) → the parent pauses the video while the cursor is over
// the strip, so the line holds still long enough to drag-select a phrase.
// `seek` (Story 7.4): clicking a line asks the parent to seek the player to that
// line's moment (the parent owns the adapter + the cue start times).
const emit = defineEmits<{ 'update:offLive': [boolean]; 'update:hovered': [boolean]; seek: [index: number] }>()

// Are we tracking the live line? True = the view auto-follows playback; false =
// the viewer has scrolled/clicked away and is browsing history/upcoming lines.
const following = ref(true)
// The line the viewer is centred on. Starts on (and, while following, tracks) the
// live line; frozen at wherever the viewer scrolled once they leave it.
const view = ref(clampIndex(props.currentIndex))

const offLive = computed(() => !following.value)
watch(offLive, (v) => emit('update:offLive', v), { immediate: true })

function clampIndex(i: number) {
  return Math.max(0, Math.min(props.lines.length - 1, i))
}

// The live line advances with playback: while the viewer is following, keep the
// view glued to it (and re-centre). Once they've scrolled away, leave the view
// put — the live line keeps moving underneath until they hit "back to now".
watch(
  () => props.currentIndex,
  () => {
    if (following.value) {
      view.value = clampIndex(props.currentIndex)
      nextTick(recenter)
    }
  },
)

// Neighbours fade with distance but stay readable, matching the mockup curve.
// The fade lives on the TEXT color alpha, not on element opacity: the plate must stay
// fully opaque black (AC-75) so bright video never bleeds through a dimmed line.
function dimTextColor(i: number) {
  const dv = Math.abs(i - view.value)
  const alpha = Math.max(0.5, 0.98 - dv * 0.12).toFixed(2)
  return `rgba(255, 255, 255, ${alpha})`
}

// --- Reel positioning ---------------------------------------------------------
// Measure the viewed line and translate the reel so THAT line's centre sits at the
// subzone centre. Measuring (rather than assuming a uniform row height) keeps the
// live line reliably centred even though the current line is taller than the rest.
const zoneEl = useTemplateRef<HTMLElement>('zoneEl')
const reelEl = useTemplateRef<HTMLElement>('reelEl')
const offsetY = ref(0)
const positioned = ref(false) // suppress the transition for the first placement

function recenter() {
  const zone = zoneEl.value
  const reel = reelEl.value
  if (!zone || !reel) return
  const child = reel.children[view.value] as HTMLElement | undefined
  if (!child) return
  const lineCenter = child.offsetTop + child.offsetHeight / 2
  offsetY.value = zone.clientHeight / 2 - lineCenter
}

// Scrolling or clicking leaves the live line: stop following and move the view.
function onWheel(e: WheelEvent) {
  following.value = false
  view.value = clampIndex(view.value + (e.deltaY > 0 ? 1 : -1))
}

// Story 7.4: clicking a line SEEKS the player to that line's moment and resumes
// following the live line from there (a plain click, not a drag-select capture — the
// browser suppresses the click that follows a drag, so the two never both fire).
function onLineClick(i: number) {
  emit('seek', i)
  following.value = true
  view.value = clampIndex(i)
  nextTick(recenter)
}

// "Back to now": resume following and snap the view back to the (moving) live line.
function backToNow() {
  following.value = true
  view.value = clampIndex(props.currentIndex)
  nextTick(recenter)
}
// `zoneEl` is exposed so the container (RollingSubtitles) can scope a text
// selection to THIS strip when turning a drag-selection into a capture (Step A).
defineExpose({ backToNow, zoneEl })

// Re-centre whenever the viewed line changes (animated), and on resize.
watch(view, () => nextTick(recenter))
function onResize() {
  recenter()
}

// Re-centre AFTER the rendered line sizes actually change. `recenter()` derives the
// reel's translate from the viewed line's measured geometry (offsetTop/offsetHeight);
// when the responsive font (`--sa-strip-font`) or the fullscreen inset changes, line
// heights reflow and the old translate goes stale — the live line drifts / appears to
// self-scroll. A ResizeObserver fires AFTER layout, so recenter reads FRESH post-reflow
// geometry and re-locks the live line to the zone centre. This covers every size
// source at once: window resize, theater, fullscreen enter/exit, and the font update —
// so we no longer depend on window `resize` (which could run pre-reflow). No feedback
// loop: recenter only changes the reel's transform (translateY), which does NOT alter
// the observed content's layout size, so the observer isn't re-triggered by it.
let ro: ResizeObserver | null = null

onMounted(() => {
  window.addEventListener('resize', onResize)
  if (typeof ResizeObserver !== 'undefined' && reelEl.value) {
    ro = new ResizeObserver(() => recenter())
    ro.observe(reelEl.value)
  }
  // Place the reel on the live line before the first paint the user notices, then
  // enable the scroll transition on the next frame so it doesn't animate on load.
  nextTick(() => {
    recenter()
    requestAnimationFrame(() => {
      positioned.value = true
    })
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  ro?.disconnect()
  ro = null
})
</script>

<style module>
/* Palette as local custom properties on the component root. */
.subzone {
  --sand: #ecc79c;
  --sand-text: #4a2e0f;
  position: absolute;
  /* Symmetric horizontal inset. Windowed = 0 (full player width). Fullscreen: set to
     a % per side by RollingSubtitles (--sa-strip-inset) so the whole subzone — the
     visible strip AND its pointer-events area — narrows + centres, clearing YouTube's
     fullscreen side controls (like/dislike/comment/share). 0 fallback if unset. */
  left: var(--sa-strip-inset, 0);
  right: var(--sa-strip-inset, 0);
  /* Sit clearly ABOVE YouTube's bottom control bar / timeline. The whole subzone
     captures pointer events (for reel scroll/click), so if it dips into the
     control row it swallows the mouse and the native seek bar goes dead — keep it
     raised. Tunable. */
  bottom: 90px;
  height: 124px;
  overflow: hidden;
  /* Finding #1: the band is click-through; only the reel + its text lines capture
     pointer events (see the template comment), so the video's click-to-pause /
     dblclick-fullscreen still work on the empty parts of the caption area. */
  pointer-events: none;
  /* Soft fade toward the top/bottom edges so history dissolves out of view. */
  -webkit-mask-image: linear-gradient(transparent, #000 28%, #000 72%, transparent);
  mask-image: linear-gradient(transparent, #000 28%, #000 72%, transparent);
}

/* Hide the browser's hard-blue selection INSIDE the strip only — useSelectionOverlay
   draws its own soft, rounded blue plaque instead (::selection can't be rounded/padded).
   Scoped to .subzone so it never touches selections in the sidebar / capture card / rest of
   the page. `color: inherit` keeps the text colour unchanged under the selection. */
.subzone ::selection {
  background: transparent;
  color: inherit;
}

.reel {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  /* No flex gap: the inter-line spacing comes from each line's TRANSPARENT vertical border
     (see .line), so the gap between lines is HITTABLE — and only as wide as the TEXT, not
     the whole band. The reel itself stays pointer-events:none (inherited from .subzone): the
     empty areas LEFT/RIGHT of the centred text fall through to the video, and only the text
     plus the gaps directly above/below it capture hover/scroll. A wheel over a line still
     bubbles up to this reel's @wheel handler even though the reel is click-through. */
  gap: 0;
  transition: transform 0.28s cubic-bezier(0.2, 0.7, 0.2, 1);
}

/* First placement only: snap into position without sliding in from the top. */
.noAnim {
  transition: none;
}

.line {
  cursor: pointer;
  /* Finding #1: only the text lines capture pointer events; the band around them is
     click-through so the video's click-to-pause / dblclick-fullscreen still work. */
  pointer-events: auto;
  /* Step A: the strip is where phrases are captured now (it hides the native
     caption line), so its text must be drag-selectable. A plain click still
     browses/seeks (collapsed selection → no capture); a drag selects a phrase. */
  -webkit-user-select: text;
  user-select: text;
  max-width: 84%;
  text-align: center;
  /* Finding #5: WRAP long lines instead of nowrap + ellipsis-truncation. Selection
     returns the full DOM text, so a truncated line would let a drag capture words the
     user can't see. Wrapping keeps visible text == selectable text. Segmented ASR lines
     are short (≤12 words), so wrapping is rare in practice. */
  white-space: normal;
  overflow-wrap: break-word;
  border-radius: 6px;
  line-height: 1.3;
  color: #fff;
  /* TRANSPARENT vertical border = a hittable half-gap above and below each line (two of
     them meet to form the full inter-line gap). It extends the line's hit box into the gap
     so the cursor moving between lines never leaves the hover zone — but ONLY over the
     text's own width (a border adds no horizontal extent), so the empty band left/right of
     the text stays click-through. The plate background is clipped to the padding box (.cur /
     .other) so this border stays invisible. */
  border-top: calc(var(--sa-strip-font, 17px) * 0.205) solid transparent;
  border-bottom: calc(var(--sa-strip-font, 17px) * 0.205) solid transparent;
}

/* Current (live) line: responsive font from the player width (via --sa-strip-font,
   set on the strip host by RollingSubtitles). Padding is in `em` so it scales with
   the font — the pill grows/shrinks with the text. 17px fallback if the var is unset
   (e.g. the preview harness, which doesn't set it). */
.cur {
  font-size: var(--sa-strip-font, 17px);
  font-weight: 500;
  opacity: 1;
  padding: 0.3em 0.7em;
  background: #000;
  /* Keep the plate around the text only — not under the transparent hit border (.line).
     With fully opaque plates (AC-75) this clip is load-bearing: without it the plate
     would paint under the transparent borders and visually merge adjacent lines. */
  background-clip: padding-box;
}

/* Neighbour lines: ~0.72× the current-line size; padding again in `em`.
   The plate is fully opaque black (AC-75 / UX-DR-14) so the text stays legible over
   bright video; the dimming-with-distance lives on the TEXT (inline color alpha from
   dimTextColor), never on the element — element opacity would make the plate
   translucent again. */
.other {
  font-size: calc(var(--sa-strip-font, 17px) * 0.72);
  font-weight: 400;
  padding: 0.15em 0.77em;
  background: #000;
  background-clip: padding-box;
}

.kw {
  display: inline-block;
  /* `em` so the karaoke word-pill spacing scales with the current-line font. */
  padding: 0 0.18em;
  border-radius: 6px;
  transition: all 0.18s ease;
}

.on {
  background: var(--sand);
  color: var(--sand-text);
  transform: scale(1.12) translateY(-1px);
}
</style>
