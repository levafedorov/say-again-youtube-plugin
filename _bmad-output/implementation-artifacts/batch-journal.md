# Batch journal — batch/subtitle-strip-blanks

**Opened:** 2026-08-14
**In it:** Our subtitle strip renders empty a few seconds into playback and after seeking, while native YouTube captions show through (prod 1.2.1)

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

## A second batch is open at the same time — read this first

`batch/throttle-bulk-billing` (DW-7 / DW-147 / DW-44) is **open and frozen**, parked by Lev on
2026-08-14 when this production defect arrived. It never reached a checkpoint, so nothing from
it was ever loaded in Chrome and moving the main worktree here broke nothing (§13.11's reason
for the rule did not apply). Its two track worktrees — `say-again-fix-trusted-client-ip` and
`say-again-fix-bulk-upload-capacity` — are untouched and hold work in progress; **do not prune
them, do not merge them, do not `wt done` them.** Two of its agents were interrupted mid-run by
a session restart, so those two worktrees may hold uncommitted changes.

## Intake (§13.3)

- **`prod-reports/1.2.1/image.png`** — the screenshot Lev added on 2026-08-14. It shows the
  player with **two empty dark bars** where our strip's lines belong, and YouTube's own caption
  line rendering below them ("perceived. I didn't even know what what / I was scared"). The
  empty bars are `SubtitleSkeleton.vue`, the DW-71 placeholder — so the strip is not missing,
  it has been replaced by the "transcript still coming" shimmer.
- **Lev's description in session:** our subtitles load correctly on starting a video; **5–10
  seconds later** they are replaced by the placeholder while native captions keep working; and
  **the same happens after every seek**.
- **User complaints:** none.

**Affected version: 1.2.1**, the published build. Whether this is a regression and from which
version is **not yet known** and is part of the first item's work, not an assumption.

One item. The batch does not grow (§13.10).

## Items and acceptance

| # | Item | Acceptance | Track |
|---|---|---|---|
| 1 | The strip goes blank mid-playback and after seeking, and the placeholder takes its place | S1–S7 below | `fix/strip-goes-blank` |

### Item 1 — the strip is replaced by the placeholder while the video keeps playing

**What the person does and sees, from the report:** they open a video with subtitles. Our strip
appears and works — they can read it, scrub it, save from it. Five to ten seconds in, without
them touching anything, the text disappears and two shimmering empty bars sit where it was;
YouTube's own captions carry on underneath. Seeking anywhere reproduces it. The extension is not
obviously broken — the deck, the pill and the panel are all still there — so what it reads as is
*our subtitles stopped working on this video*.

**Where the mechanism has to be**, stated so the track starts from evidence rather than from a
blank page. The placeholder is drawn by exactly one condition (`lib/player-ui/strip-visibility.ts`,
`showSkeleton`): `!transcriptReady && stillTrying && waited ≥ SKELETON_DELAY_MS && canDraw…`.
`SKELETON_DELAY_MS` is **400 ms** (`lib/tuning.ts:116`), so the 5–10 seconds Lev sees is not the
delay — it is how long it takes for `transcriptReady` to flip. And `transcriptReady`
(`RollingSubtitles.vue:343`) is
`store.captured && store.videoId !== '' && store.videoId === currentVideoId`.

So one of three facts changes while the video plays: the words empty, the store's `videoId`
becomes `''`, or it stops matching the video on screen. The words are emptied only by `reset()`,
which has exactly one caller — `App.vue:1251`, on mount — so the first is the least likely.

**The leading hypothesis, and it is a hypothesis the track must PROVE or KILL, not inherit.**
`setTranscript` (`stores/transcript.ts:94-106`) is the **only setter in that store with no
per-video guard**. Its two neighbours both have one and both say why in their comments:
`setCaptionTracks:113` drops an answer for another video, `markAutoCaptionsExhausted:120` the
same, because "YouTube navigates without reloading, so a late answer for the page we just left
would otherwise decide" the current page. `setTranscript` takes whatever arrives and writes
`videoId.value = next.videoId` unconditionally. Its feeder passes
`d.videoId ?? ''` (`transcript-source-mainworld-body.ts:149`), so a message that carries no
video id sets the store's id to the empty string — which alone makes `transcriptReady` false
while the words are still there. A message carrying a *different* video's id does the same by
the third term. Either way the strip dies and the skeleton takes over, because `stillTrying`
stays true and nothing ever repairs it. What is NOT yet known is **what makes a second
timedtext body arrive** 5–10 seconds in and on every seek — the track has to find that and say
it out loud, because the guard is only correct if it does not also drop the legitimate arrivals.

Note the trap in the obvious fix: `App.vue:1251` calls `reset(adapter.getCurrentVideoId())`, and
when the player is not ready that argument is `''`. A strict equality guard added naively would
then reject the first real transcript for ever and the strip would never appear at all. Whatever
guard is written must handle "we do not know yet" as a distinct state from "this is a different
video".

**Acceptance:**

- **S1.** On a captioned video, once our strip has appeared it **stays** for the whole video:
  it is never replaced by the placeholder while the same video keeps playing, with no
  navigation, no ad and no track change.
- **S2.** Seeking — forward, backward, repeatedly, and by clicking the progress bar — leaves the
  strip in place and showing the text for the new position.
- **S3.** The root cause is **named and demonstrated**, not inferred: a test reproduces the exact
  sequence that flips `transcriptReady` (the arriving message, its video id, what triggers it),
  and that test fails on the current code and passes after the fix.
- **S4.** Everything the placeholder legitimately exists for still works. A video whose
  transcript has genuinely not arrived yet still shimmers after 400 ms; a video the server
  positively says has no caption tracks still gets the plain "No subtitles here" notice and
  never shimmers for ever; and the two are still mutually exclusive by construction.
- **S5.** The Option-A floor is not weakened to get there. The strip must still refuse to draw —
  and hand the caption line back to YouTube — during an ad, in the miniplayer, on a live stream,
  while YouTube suppresses its own line, and when the viewer has captions off. The strip must
  still never show the **previous** video's text after an SPA navigation, which is the invariant
  the missing guard was presumably meant to protect and which the fix must not trade away.
- **S6.** An SPA navigation to another video still lands correctly: the old text never appears
  on the new video, and the new video's strip appears once its transcript arrives.
- **S7.** Whether this is a regression is answered in writing — which released version last
  behaved correctly, or a statement that it never did, with the evidence for whichever it is.
  If it is a regression, the change that caused it is named.

**Not in this item (fence):** the strip's appearance, fonts and geometry; the capture and save
paths; the skeleton's own visual design; DW-70's empty-body behaviour beyond what S3 needs to
explain this defect; and any change to how the main-world sniffer is injected.

## Public interface (§13.4)

The observable contract is the store's, and it is what the test author writes against:

```ts
// packages/extension/src/stores/transcript.ts
/** Accepts a transcript ONLY for the video the store is currently waiting on.
 *  A transcript for a different video is dropped, exactly as setCaptionTracks and
 *  markAutoCaptionsExhausted already drop theirs. '' as the store's current id means
 *  "not yet known" and must NOT be treated as "a different video" — the mount path
 *  reset('') is the normal case when the player has not answered yet. The store's
 *  videoId is never SET to '' by an arriving transcript. */
setTranscript(next: { videoId: string; words: TranscriptWord[]; cues: TranscriptCue[] }): void
```

The exact rule for the "not yet known" case, the feeder's `?? ''`, and whether the fix belongs
in the store, in the feeder, or in both is the **track's design call** — it is one file's
contract, not a cross-cutting decision, so no separate architecture stage runs for this batch
(§13.5 runs it for features; this is a single defect). If the fix turns out to need a change to
the Option-A floor or to a `DD-xx`, that is the moment to stop and hand it back to me: shared
documents are the batch branch's (§13.2 duty 3).

## Out and back

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `chore/tests-strip-goes-blank` (tests, §13.6) | 2026-08-14 | — | Written on its OWN branch, in parallel with the fix, by an author who could not see it — the strongest form of the separation. 14 tests, committed before their first run, **all 14 red on the unfixed code**, three of them reproducing the screenshot state exactly (`{strip:false, skeleton:true}` mid-playback). Merged into the fix branch: all green, nothing else moved. |
| `fix/strip-goes-blank` (item 1) | 2026-08-14 | — | Cause confirmed **live, twice independently**: YouTube fetches the pre-roll advertisement's own caption track and the sniffer forwards it tagged with the ad's video id (`rzO81StoLZM`, a Czech dish-soap commercial, 1102 B; `LVdnvbQSixQ` at ms 2820 with `ad-showing` true). Fix is two lines in `setTranscript`. Merged into the batch at `18c6521`. Under review. |

### Live-YouTube run (§13.2 — once per batch, on this branch, main worktree)

Production build, real Chromium, real youtube.com, on the **fixed** code:

- **`seeking forward, then back, then by clicking the progress bar` — PASSED.** And it passed through a **mid-roll ad** (`state=none t=3.23s ad=true` at the 415 s seek), after which the strip returned with the correct text for the new position. That is the exact ordering the defect needs — a foreign caption body arriving *after* the strip is already up — and it is the one the check's author could not produce on the unfixed build.
- **`the strip … is still there a minute later, untouched` — INCONCLUSIVE on three attempts**, always for the same harness reason: `playback never started (currentTime 4.14 → 0.75)`. Time running backwards is the harness mis-reading an ad's own clock as the content's. Per `e2e/live/README.md` that is neither a pass nor a failure. **It is not evidence the fix works and it is not evidence it does not** — it is a gap in the harness, recorded as such and carried to the deferred list rather than dressed up.

So the live suite contributes one genuine pass on the seek path and one unusable verdict. The untouched-playback path is proved at the unit level and by Lev's manual check, not by the live suite.

## Questions for Lev (§13.7)

| Question | Option taken |
|---|---|

## Deferred (§13.8)

| Item | Why it was deferred |
|---|---|
| **The capture path has the SAME defect, one layer down.** `createMainWorldBodyTimingSource` keeps its own private word list and it is still overwritten by the advertisement's body (`transcript-source-mainworld-body.ts:145`). That list is what gives a saved phrase its precise spoken time, so after a pre-roll a phrase saved from the strip is not found in it and the save silently falls back to coarse timing. | Same defect class, same message, but the capture path is fenced out of this item and the fix is a different file with a different owner. **It does not blank anything and it does not lose a card** — the card is still saved, its start time is just less precise. Small, and it wants its own item rather than being smuggled into a hotfix. |
| **The watch app appears to remount on the same video.** Every live run showed two `request-timedtext` / `request-caption-tracks` / `request-auto-captions` triples for the *same* video id, 2–6 seconds apart. DD-20's same-`?v=` churn guard in `content/index.ts` exists to prevent exactly that. | Currently benign — the buffered replay refills the store — but it re-issues the auto-caption toggle and restarts the DW-71 wait clock, so it is a latent cause of exactly the class of bug this batch is fixing. Diagnosing it is its own investigation, not a line in this one. |
| **The live check's untouched-playback half cannot reach a verdict.** Three runs, all `playback never started (currentTime 4.14 → 0.75)` — the harness reads the ad's own clock as the content's and concludes nothing is playing. | The check is committed and its seek half works; the fix is in `e2e/live/harness.mjs`'s playback detection, which is harness work outside this item's fence. Recorded rather than left as an unexplained inconclusive that the next person reads as flakiness. |
| **The extension suite's skip count is environment-conditional** — 13 skipped in the main worktree, 21 in the track's, on unmodified trees. The Firefox build-target checks skip when the build predates `package.json`. | Not caused by this work and not hiding a failure, but it means "skipped" is not a stable number to compare across worktrees, which is worth knowing before someone reads a diff in it as a regression. Related to the frozen batch's DW-154. |
