> **Historical — absorbed into docs/mvp/dd.md (DD-16) and considerations.md (T-55).** Kept because it is cited from DD-16, SRS §4.13 and story files.

Updated: 2026-07-23

# Rolling Subtitles + Karaoke — Feasibility Analysis (Track B)

**Status:** feasibility analysis only — NO prototype built. This document answers the go/no-go
question for a future prototype and sets its acceptance bar.

**The redesign demand** (per the mockup map, now `docs/mvp/ux.md` §3 "Shared principles"): the plugin will
(a) draw its OWN rolling subtitle strip that **replaces YouTube's native caption line** — current line
sharp on black, dimmed neighbors, scroll/click through history, a blue "back to now" control; and
(b) do **karaoke word-highlight** ("warm sand" `#ecc79c` pill) that follows the spoken audio.

**What exists today:** the extension only **observes** the native caption line. It never renders its
own subtitles. It reads the native line so the user can select text from it, and it derives a replay
timestamp for that selection. Replacing the native rendering and driving a per-word highlight are both
brand-new responsibilities.

---

## 1. Current capture architecture (how timing/words are obtained today)

Everything below is verified against the code in this worktree, not from notes.

### 1.1 The json3 sniff (the one and only timing source)

- **Main-world sniffer** — `packages/extension/src/entrypoints/timedtext-sniffer.content.ts:5-63`.
  Runs in the PAGE's JS context (`world: 'MAIN'`, `runAt: 'document_start'`). It monkey-patches
  `window.fetch` (line 16) and `XMLHttpRequest.prototype.open`/`send` (lines 40-61). When the player
  requests a URL containing `/api/timedtext` (predicate `isTimedtext`, line 10-11), it clones the
  response body and forwards the raw text to the isolated content script via
  `window.postMessage({ source: 'sayagain-sniffer', type: 'timedtext-body', body }, '*')` (line 12-13).
  No extra permissions, no re-fetch — it reads the player's own response.

- **Timing source** — `packages/extension/src/lib/capture/transcript-source-mainworld-body.ts:9-34`.
  Listens for that postMessage (line 12-22), and on receipt runs `parseJson3(JSON.parse(body))`
  (line 16). If the body is not json3 (e.g. XML `fmt`), the `try/catch` swallows it and keeps the
  previous words (line 18-20) — **a miss leaves `words` empty or stale, silently.**

- **json3 parsing** — `packages/extension/src/lib/capture/timedtext.ts:18-37` (`parseJson3`).
  Walks `json.events[]`; for each event `base = ev.tStartMs`; for each `seg`, the spoken start is
  `segStart = base + (seg.tOffsetMs ?? 0)` (line 28). Critically (line 29-33):
  - **ASR / auto-generated captions**: one word per seg, each with its own `tOffsetMs` → **true
    per-word spoken times.**
  - **Manual captions**: a seg can hold several words; they all get the seg's start (per-word offsets
    only exist for ASR). → **line/cue-level timing only, not per-word.**
  Output is a flat ordered list `TranscriptWord[] = { w, startMs }` (line 4-7).

- **Selection → time matching** — `findSelectionStartMs`, `timedtext.ts:45-84`. Tokenizes the selected
  text, finds the word-sequence in the transcript, and disambiguates repeated phrases by preferring the
  occurrence at/just-before current playback time (score at line 77). Returns the first word's `startMs`.

### 1.2 The head-start offsets

- **Primary head-start = 0.3 s** — `transcript-source-mainworld-body.ts:7,28`
  (`HEAD_START_SEC = 0.3`): replay seeks to `startMs/1000 − 0.3`, so playback begins slightly before
  the word is spoken.
- **No-answer fallback = 0.75 s** — `use-subtitle-capture.ts:14,57-59`
  (`FALLBACK_HEAD_START_SEC = 0.75`): when the timing source returns `undefined` (transcript not loaded,
  word not found), the timestamp falls back to `currentTime − 0.75`.
- Both are fixed constants, no dynamic calibration — documented as trade-off **T-23** in
  `docs/mvp/considerations.md`.

### 1.3 The WeakMap "caption-appearance-time" approach — PROPOSED, NOT built

The DOM caption-appearance-time source (a `WeakMap<Element, number>` that stamps each
`.ytp-caption-segment` with `video.currentTime` at the moment it appears via a `MutationObserver`) is
**only a proposal** in `docs/temp/timestamp-capture-improvement.md` (Variant 2) and a box in the target
diagram `architecture-capturing.drawio` (`DOM CAPTURING (caption appearance time) FALLBACK`). A grep for
`WeakMap|appearance|firstSeen` across `packages/extension/src` returns **no matches** — it does not
exist in code. Today's real fallback is just `currentTime − 0.75` (`b3` in the diagram). The diagram's
"Capturing orchestrator" that chains json3 → DOM → crude is **not implemented either**; `App.vue:82`
wires exactly one source (`createMainWorldBodyTimingSource`).

### 1.4 Selection plumbing (how the native line is made usable today)

- `use-subtitle-capture.ts:30-67` — captures a mouse-up text selection inside the caption area, gets
  the replay timestamp, and builds a `SelectedPhrase`. Reaches the DOM only through the
  `VideoPlayerAdapter` seam.
- **The adapter is the only module that knows YouTube's markup** —
  `youtube-player-adapter.ts`: caption container `.ytp-caption-window-container`, segment
  `.ytp-caption-segment` (lines 7-9); `isWithinSubtitle` / `getCaptionSegment` / `findCaptionSegments`
  (lines 111-125); CSS override making captions selectable (line 127-132).
- **Drag/selection conflict is already solved** — `use-subtitle-capture.ts:30-44` +
  `docs/temp/youtube-subtitle-drag-investigation.md`: block `mousemove` propagation in capture phase
  and `preventDefault` on `dragstart` so YouTube's drag-to-reposition doesn't hijack text selection.
- `use-hover-to-pause.ts` — pauses on hover over the caption area; **T-27** notes its DOM-robustness
  limitation (a stationary cursor over a replaced caption line can stay stuck-paused).

**Bottom line:** today we hold a fully-parsed, per-word (for ASR) transcript with real spoken times in
memory the whole time — but we use it only to time a single click, and we render nothing. The redesign
asks us to (a) render a continuous strip from that same data, and (b) highlight the current word in
real time.

---

## 2. The make-or-break question, analyzed

**Question: what happens when the json3 timedtext sniff is MISSING or unavailable?**

The sniff can miss for the reasons documented in **T-24**:
1. **Timing race** — the timedtext request fires *before* the main-world script installs its patch.
   `runAt: 'document_start'` makes this rare but not impossible on a warm SPA navigation.
2. **Served from cache** — the player reuses an already-fetched track; no fresh `fetch`/XHR to intercept.
3. **Wrong format** — the body arrives as XML (`fmt` other than json3); `parseJson3` returns empty and
   the `catch` in `transcript-source-mainworld-body.ts:18-20` silently ignores it.
4. **No captions at all** — a video with no CC track: nothing is ever requested.
5. **SPA re-navigation** — the user clicks to the next video; whether a new timedtext request is
   observed depends on cache and on the content script's lifecycle across `yt-navigate`.

**Why this is a low-severity miss TODAY:** the transcript only times a manual click. On a miss, the code
falls back to `currentTime − 0.75` (`use-subtitle-capture.ts:57-59`). The user still gets a card; the
replay is just slightly less precise. **A miss = one imperfect timestamp. Soft, invisible, recoverable.**

**Why the same miss is CATASTROPHIC with rolling subtitles:** if the strip **replaces** the native
caption line and the transcript is the strip's data source, then a miss means the strip has **nothing
to render** — while the native line it replaced is gone. The user sees **no subtitles, or a frozen
strip**, on a video that plainly has captions. This is not a precision nit; it is a total loss of the
core feature, and worse than doing nothing (because we removed the working native line). **This is the
gate.** Karaoke also goes dead in the same miss, but karaoke degrading is tolerable; the *strip* going
dead is not.

### Fallback options

- **Option A — Never hide the native line until our strip has data; on any miss, show native captions.**
  Keep YouTube's caption line rendered (or instantly un-hide it) whenever the transcript source has not
  produced words for the current video. Our strip is drawn only when we have a live transcript; the
  moment we don't, the user sees exactly what YouTube shows today.
  - Pros: zero-regression floor — the worst case is "you get native YouTube captions," which is the
    current baseline. No frozen strip is ever possible. Reuses the existing adapter selectors to toggle
    native visibility.
  - Cons: two rendering modes to build and switch between; a visible "pop" if we swap mid-video; we must
    detect the miss reliably and quickly (a short grace window before deciding "no transcript").

- **Option B — Degrade karaoke to line-level, but still require a transcript for the strip.**
  If json3 is present but only cue-level (manual captions, §1.1), draw the strip and highlight the whole
  current *line* instead of the current *word*.
  - Pros: covers the manual-caption case cleanly (we already only have line timing there); the strip
    still works.
  - Cons: does **not** solve the *missing-transcript* case (§2 reasons 1-4) — it only handles
    "transcript exists but coarse." Must be combined with A or C for the true miss.

- **Option C — Build the DOM caption-appearance-time source (the T-24 / diagram fallback) as the
  strip's second data source.**
  Implement the proposed `WeakMap` + `MutationObserver` source (§1.3): stamp each native
  `.ytp-caption-segment` with `video.currentTime` as it appears, and feed the strip from the DOM text +
  those stamps when json3 is absent.
  - Pros: gives the strip *continuous line-level content and timing* even with no json3 (as long as
    native captions render into the DOM), so we can keep our own strip look-and-feel instead of falling
    back to YouTube's chrome. Matches the target architecture in `architecture-capturing.drawio`.
  - Cons: line-level only (no per-word karaoke); more moving parts (an observer racing YouTube's caption
    churn, ties into the T-27 robustness concerns); still fails on a true no-CC video (reason 4), so it
    too must sit on top of Option A as the ultimate floor.

### RECOMMENDATION

**Adopt Option A as the mandatory floor, layered as: json3 (per-word karaoke) → DOM appearance-time
source [Option C] (line-level strip + line highlight) → native captions [Option A] (never a frozen
strip, never worse than today).**

Concretely:
- The native caption line is hidden **only while our strip actually has live data** for the current
  video; otherwise native captions stay visible. This guarantees the worst case is "plain YouTube
  captions," never "nothing."
- When json3 is present → full per-word karaoke on the strip.
- When json3 is absent but native captions are rendering → build the DOM appearance-time source
  (Option C) so the strip still exists, with **line-level** highlight (Option B's degrade).
- When there are no captions at all → we render nothing and never touch the native line (there is
  nothing to replace); the "no subtitles" banner from the mockups covers this.

This makes the make-or-break question **answerable and safe**: replacing the native line is only ever
done when we can prove we have something at least as good to put in its place. A frozen/blank strip is
structurally impossible.

---

## 3. Risk split

### LOWER risk — karaoke word-timing

The data is **already parsed and in memory** — `parseJson3` produces per-word `startMs`
(`timedtext.ts:28`), the same data the 0.3 s head-start already relies on. Karaoke is fundamentally
"given `video.currentTime`, find the current word in a list we already hold, and style it." No new data
source is required for ASR/auto-generated captions. The main open question is *rendering cost per frame*
(see §6), not *data availability*.

Caveat: **per-word timing only exists for ASR captions.** For manual captions the transcript is
cue/line-level (§1.1, and **T-12**), so word-level karaoke there must either interpolate word times
across the cue (approximate) or degrade to line-level highlight. This is a quality ceiling, not a
blocker.

### HIGHER risk — reliable continuous transcript + replacing native rendering

The strip must be **continuously correct** and must **survive events the current click-time code never
had to care about**, because today a wrong frame is invisible (nobody is looking at a rendered strip)
whereas with the strip a wrong frame is on screen. Edge cases the replacement MUST survive:

| Edge case | Why it is hard for the strip |
|---|---|
| **Seek** (scrub / click a history line / our own replay) | The strip must jump to the new position instantly and re-pick the current word; the "back to now" state must reconcile. |
| **playbackRate change** (0.5×–2×) | Word-highlight timing is derived from `currentTime`, so it should hold — but must be verified at 1.5×/2× where per-frame drift and word density are worst. |
| **Buffering / stall** | `currentTime` stops advancing; the strip must freeze in place, not skip, and resume cleanly. |
| **Ads** | The main video element is swapped/hidden; timedtext for the ad is not our track. Strip must blank during ads and re-attach after (ties to `docs/temp/replay-ad-interruption.md`). |
| **Fullscreen / theater / resize** | The strip is our own DOM; it must re-position and re-scale with the player across all three layout modes (mockup `minimal-design-mockup-responsive.html` already assumes this). |
| **Live streams** | timedtext arrives incrementally / may be absent; there is no complete transcript. Strip must handle a growing, possibly-late transcript or fall back (Option A). |
| **Auto-translated tracks** | The user turns on "auto-translate" → a different timedtext URL/body; the sniffer must pick up the new track and the strip must switch languages without freezing. |
| **No-CC videos** | Nothing to render; must not blank a native line that isn't there (Option A floor). |
| **SPA navigation** (`yt-navigate`) | New video, new/cached transcript; the strip, the sniffer, and the transcript store must reset together (ties to the per-navigation re-mount noted in **T-29**). |
| **User toggles CC off** | If the native line is hidden by us and the user turns CC off, expectations must stay coherent (our strip is not YouTube's CC button). |

The rendering-replacement risk is dominated by these *lifecycle/layout* cases, not by the timing math.
That is why §2's floor (never hide native unless we have data) is the safety net for most of this table.

---

## 4. GO / NO-GO acceptance bar for the eventual prototype

Concrete and measurable. The prototype is a **GO** only if ALL of the following hold; any failure is a
**NO-GO** (or a scoped-down GO to line-level-only).

**Karaoke accuracy**
1. On **auto-generated (ASR)** captions, the highlighted word tracks the spoken audio within **±150 ms**
   at **1×** and at **1.5×**, on **3 distinct test videos**. (Measured by eye against audio + spot-checked
   against `startMs` values.)
2. On **manual** captions, at minimum the **current line** is highlighted correctly within ±150 ms
   (word-level is a bonus, not required — §3 ceiling).

**Strip continuity / sync**
3. The strip stays in sync (correct current line + word) across a **mid-video seek** (scrub backward and
   forward) — no drift, no frozen highlight, "back to now" returns to the live line.
4. The strip re-positions and stays readable across a **theater-mode toggle** and a
   **fullscreen toggle** and a **window resize** — no clipping, no misalignment.
5. At **1.5×** playback the highlight does not visibly lag or skip words over a continuous 60 s stretch.

**Fallback / never-worse-than-today (the gate from §2)**
6. When json3 is **unavailable** (force it: block/patch out the sniffer, or use a cached-track / XML-fmt
   case), the user sees **native YouTube captions** with **no blank and no frozen strip**. The strip is
   only ever shown when it has live data.
7. On a **no-CC video**, nothing is rendered and the player is untouched (no phantom strip, no error
   banner beyond the intended "no subtitles" notice).
8. Across an **ad** and across a **SPA navigation to the next video**, the strip blanks/resets cleanly
   and re-attaches for the new content within a couple of seconds — never showing the previous video's
   text.

**Perf (see §6)**
9. Steady-state karaoke adds no measurable jank at 60 fps and keeps the content script within
   **NFR5 (≤ 50 MB)** on a 1-hour video.

---

## 5. Prototype plan (smallest build that answers the bar)

Goal: answer §4 with the least code. Build **read-only rendering on top of the existing capture data** —
do NOT touch save/translate/sync.

**Scope of the prototype**
1. **Reuse** the existing sniffer + `parseJson3` + `TranscriptWord[]` unchanged (§1.1). No new capture
   code for the json3 path.
2. **Add a transcript store** that keeps the full parsed word list for the current video (today the
   timing source keeps it privately in `transcript-source-mainworld-body.ts`; expose it for rendering).
3. **Add a rolling strip component** (our own DOM in the existing shadow host) that:
   - renders the current line sharp + N dimmed neighbor lines,
   - on each `requestAnimationFrame` reads `adapter.getCurrentTime()` and highlights the current word
     (binary-search the word list), and
   - hides the native caption line **only while it has data** (Option A floor from §2).
4. **Wire the fallback switch**: if no words for the current video, un-hide native captions and render
   nothing.
5. **Skip for the prototype**: the DOM appearance-time source (Option C), scroll/click history, "back to
   now", save/translate integration. Line-level fallback can be faked by highlighting the whole cue when
   per-word data is absent — enough to measure §4.2.

**Specific test videos (must include all of):**
- **Auto-generated (ASR) captions** — a talking-head/lecture video with YouTube auto-captions ON
  (validates per-word karaoke, bar §4.1, §4.5).
- **Manual/professional captions** — a video with human-authored CC (validates line-level path + the
  per-word ceiling, §4.2; verify `parseJson3` yields cue-level segs).
- **A live stream** — validates incremental/absent transcript handling (§3, §4.8).
- **A no-CC video** — validates the untouched-player floor (§4.7).
- **An auto-translated track** — turn on auto-translate on the ASR video; validates track-switch (§3).
- Reuse the ASR and manual videos for seek / theater / fullscreen / resize / 1.5× checks (§4.3-4.5) and
  for the forced-json3-miss check (§4.6, e.g. temporarily disable the sniffer).

**Instrumentation:** log the chosen `startMs` vs `currentTime` at highlight time to a dev overlay so the
±150 ms bar is measurable rather than eyeballed; sample content-script memory via `performance.memory`
(Chrome) over a 1-hour play for §4.9.

---

## 6. Perf note (per-frame karaoke vs NFR5)

- **CPU / frame cost.** Karaoke needs, per frame, one `currentTime` read + one lookup into the word
  list. With the word list kept sorted by `startMs`, the lookup is a **binary search (O(log n))** or an
  advancing cursor (**O(1)** amortized, since playback is monotonic between seeks). A DOM update happens
  only when the highlighted word actually **changes** (a few times per second at speech rate), not every
  frame — so the per-frame work is a comparison, and `requestAnimationFrame` naturally throttles to the
  display refresh and pauses in background tabs. This is cheap and is **not** the risk; the risk is doing
  a layout-thrashing DOM write every frame, which the "update only on word change" rule avoids.
- **Memory vs NFR5 (content script ≤ 50 MB).** The transcript itself is small: a 1-hour video is on the
  order of ~10k words; `TranscriptWord` is a short string + a number, so the parsed array is a few MB at
  most — comfortably inside 50 MB. The strip's DOM is a handful of line elements (current + a few
  neighbors + a bounded history window), not the whole transcript, so DOM memory is bounded regardless
  of video length. **Risks to watch:** (a) retaining multiple transcripts across SPA navigations —
  the store must drop the previous video's words on `yt-navigate` (ties to **T-29**); (b) an unbounded
  history buffer for scroll-back — cap it. With those two disciplines, staying under NFR5 is
  straightforward; the prototype's §4.9 memory sample confirms it.

---

## Summary verdict

- **Karaoke (data side): feasible, lower risk** — the per-word data already exists for ASR captions and
  is already trusted for the head-start; per-frame cost is negligible with an advancing cursor + update-
  on-change.
- **Replacing the native line: feasible ONLY with a hard fallback floor.** The single make-or-break
  issue is the json3 miss (T-24): a miss must never blank or freeze the strip. Layer json3 → DOM
  appearance-time → native captions, and hide the native line only while the strip has live data.
- **Highest residual risk is lifecycle/layout** (seek, ads, fullscreen/theater, live, auto-translate,
  SPA nav), not the timing math — which is exactly what the §4 acceptance bar and §5 test-video set are
  built to exercise before committing to the rewrite.
