# Live checks — the real extension against the real YouTube

**Updated:** 2026-07-31

Everything in `e2e/` next door runs against **local snapshots** of YouTube and a fake
backend. That is what makes it fast, deterministic and safe to run on every change — and
it is also its blind spot: a snapshot has no YouTube router, no embedded player, no
recommendations and, above all, **no ads**. A whole class of behaviour is invisible to it.

This folder is the other half. It runs the **production build of the extension** in a real
Chromium against **live youtube.com**, by hand, when you have touched something the
snapshots cannot see.

It is slow (minutes, mostly spent waiting out real ads), it needs the network, and YouTube
can change under it. That is the trade. Do not try to put it in CI — see "Why this is not
a canary" below.

## Running it

```bash
# 1. Build the PRODUCTION bundle (not --mode e2e, which points at the fake backend)
pnpm --filter @say-again/extension build

# 2. Run every check, in a visible browser
pnpm --filter @say-again/extension e2e:live

# just one file
pnpm --filter @say-again/extension e2e:live deck-jump
pnpm --filter @say-again/extension e2e:live capture

# no window (you lose the ability to see what happened — rarely what you want)
HEADLESS=1 pnpm --filter @say-again/extension e2e:live
```

Exit code is 1 if any check **failed**. A check can also come back **INCONCLUSIVE** — most
often "an ad was still playing when the observation window ran out". That is not a failure
and does not fail the run: the honest response is to run it again, not to conclude the
code is broken.

The browser always launches with `--mute-audio`. Do not remove it: these runs are headed
by design and they play real videos.

## When to run it

- anything touching **navigation or seeking** — `youtube-player-adapter.ts`,
  `navigation-trigger.ts`, `land-on-moment.ts`
- anything touching the **review player** — it frames a relay page which frames YouTube's
  embed, and the snapshot harness stubs the embed entirely
- anything touching **`timedtext-sniffer.content.ts`, the transcript store or the strip's
  draw gate** — `checks/capture.mjs` is the only coverage the capture path has
- before a release, as a smoke test that YouTube has not moved under us

## What is checked today

| File | Check | Why it cannot live in the snapshot harness |
|---|---|---|
| `checks/deck-jump.mjs` | deck jump lands on the saved moment, waiting out any ad | needs YouTube's real router **and** a real ad break — a measured pre-roll ran 75 s |
| `checks/deck-jump.mjs` | a jump the user abandons never yanks them later | needs a stale timer to survive inside one real document across two real navigations |
| `checks/capture.mjs` | the real sniffer captures YouTube's own transcript and the strip draws it | needs YouTube's real player to issue a real `/api/timedtext` request — a snapshot has none, so there is nothing for the sniffer to intercept |
| `checks/capture.mjs` | a phrase dragged on that strip opens the capture popup | same, one step further: the words must carry real per-word timings, not seeded ones |
| `checks/strip-persists.mjs` | the strip a viewer is already reading is still there a minute later, untouched | the 1.2.1 blank-strip report (S1). Nothing in the snapshot harness ever sends the extension a SECOND transcript, and a second arrival is what the defect turns on — the snapshot has no player to issue one |
| `checks/strip-persists.mjs` | seeking forward, then back, then by clicking the progress bar leaves the strip in place | the same report's second half (S2). A seek on a real video re-runs YouTube's caption machinery and can cross a mid-roll cue point; a snapshot's `currentTime = n` does neither |

### The capture checks, and why they matter more than their runtime suggests

`checks/capture.mjs` is the **only** test anywhere in this repository that exercises
`timedtext-sniffer.content.ts`. Every spec in `e2e/*.spec.ts` hands the transcript to the
extension by hand (`postMessage({ source: 'sayagain-sniffer', type: 'timedtext-body', … })`),
which starts the pipeline one step *downstream* of the MAIN-world script that actually
obtains it — the sole source of every transcript in the product, and the single point whose
failure makes the extension do nothing at all rather than degrade. That gap is DW-70; these
checks close it.

They assert the strip drew by reading the **host's shadow root** — Vue leaves `<!---->` in
the mount while the strip is inactive, and real content once `store.captured` is true. Never
assert on class names here: they are content-hashed CSS-module names, and an earlier attempt
that matched on them picked up YouTube's own `line-clamp` classes and reported a strip that
was not on screen.

### The strip checks, and the one thing that makes them worth anything

`checks/strip-persists.mjs` exists for a defect that shipped in **1.2.1**: our strip appears
on a captioned video, works, and five to ten seconds later is replaced by the shimmering
DW-71 placeholder while YouTube's own captions carry on underneath — and again after every
seek (`prod-reports/1.2.1/image.png`).

The load-bearing part of those checks is not the waiting or the seeking. It is that they
tell **three** states apart, because the whole defect is one being mistaken for another:

| State | How it is recognised | What the viewer sees |
|---|---|---|
| the real strip | line `<span>`s that are direct children of a `<div>`, carrying text | our subtitles |
| the DW-71 placeholder | a `[data-sayagain-skeleton]` node in the same mount | two or three shimmering empty bars |
| neither | mount empty of both | YouTube's own caption line, alone |

The skeleton is Teleported into the **same shadow host as the reel**
(`RollingSubtitles.vue:36-65`), so on the broken build `document.querySelector('[data-sayagain-strip]')`
is still there and the mount still has children. Any check that asks "is our UI mounted?"
goes green on the exact bug it was written for. `readCaptionLayer()` in `harness.mjs` is
the trichotomy; it also reads the ad flag, the video id and the clock **in the same
`evaluate`**, because a strip sampled in one turn and an ad flag sampled in the next make a
legitimately suppressed strip look like a defect when the break ends in between.

Matching the skeleton by its `data-` attribute rather than a class is the same rule as
everywhere else here: the CSS-module names are content-hashed. The attribute is in
`SubtitleSkeleton.vue` as a declared test hook.

## Writing a new check

A check file exports `checks: [{ name, why, run({ page, ctx, serviceWorker, log }) }]` and
each `run` returns `{ status: 'pass' | 'fail' | 'inconclusive', detail }`. `why` is printed
when the check fails, so write it for whoever is reading a red run at speed.

Use the helpers in `harness.mjs` rather than driving the page directly — they exist because
of the traps below.

## The traps

Every one of these produces a **wrong result rather than an error**, which is why they are
handled once in `harness.mjs` instead of in each check. They cost real time to find.

1. **`say-again-ui` is never "visible".** It is a zero-box shadow-root host, so the default
   `waitForSelector` (which waits for visibility) times out forever on a page where
   everything is fine. Wait with `{ state: 'attached' }`.
2. **The consent lightbox swallows every click.** Its real `<button>` sits inside nested
   shadow roots, so a `querySelectorAll` from the document cannot see it; its accessible
   name comes from `aria-label` ("Reject the use of cookies…"), not the visible "Reject
   all"; and a programmatic `element.click()` does **nothing**, because Polymer does not
   act on it. The harness sidesteps all of that with consent cookies and keeps a real
   Playwright click as the fallback.
3. **Extension storage persists between checks.** The profile is stable, and both the
   panel's open/closed state and the deck-replay latch are persisted — so a second check
   that blindly clicks "Cards" *closes* an already-open panel. Always `reseed()`.
4. **Real ads dwarf every reasonable timeout.** A pre-roll measured at **75 seconds**, and
   the landing logic waits ads out by design (up to five minutes). Any window shorter than
   that reads a perfectly healthy landing as a failure.
5. **To test something that lives in one document, navigate in-page.** A stale timer in the
   content script dies with its document, so a `page.goto` return would measure an empty
   room and pass. Use `navigateInPage()`, which dispatches `yt-navigate` on `ytd-app` the
   way the extension itself does (DD-23).
6. **An admittedly automated browser gets EMPTY subtitles from YouTube.** With Playwright's
   default launch flags, `/api/timedtext` is requested normally and answers **200 OK with a
   zero-byte body** (`content-type: text/html`), for every track, on every video. Nothing
   errors, nothing logs. YouTube's own captions do not appear either, our sniffer captures
   nothing, and the strip stays empty — a perfect picture of a broken extension produced by
   a working one. The discriminator is the automation fingerprint, not the profile, not the
   caption module, and not `--load-extension`: dropping `--enable-automation` and adding
   `--disable-blink-features=AutomationControlled` (together making `navigator.webdriver`
   false) turns the same request into a 32 KB `json3` body on the very next run. Both are in
   `launch()`; do not remove them while tidying the launch args. `checks/capture.mjs`
   recognises the symptom and reports INCONCLUSIVE naming this trap, rather than blaming the
   product.
7. **A selection made on our strip is invisible to `document.getSelection()`, and is cleared
   before you can read it.** The strip lives in a shadow root, so the document-level
   selection comes back empty (the product reads it via the host's own
   `shadowRoot.getSelection()`), and the capture handler clears the selection on mouseup once
   the phrase is in the popup. A check that gates on selected text therefore reports "the
   reel is not selectable" about a drag that worked perfectly. Judge the drag by the popup
   opening — that is the observable outcome. `dragStripLine()` does this.

## Why this is not a canary

A canary would tell us **automatically** when YouTube renames `yt-navigate-finish` or stops
accepting `yt-navigate` — the detection gap recorded as **DW-58**, alongside the adapter
selectors in DD-11. This harness is the expensive half of that job done: launching the real
extension against live YouTube and asserting on real playback. What is still missing is the
scheduling — somewhere to run it on a timer, and somewhere for a failure to be seen. Until
that exists, this stays a thing a human runs deliberately.

## Ephemera

`.output/live-profile/` is the browser profile (cookies, so the consent dialog is answered
once). It is inside `.output/`, so it is already ignored by git. Delete it if a run starts
behaving strangely.

The video ids are ordinary public videos picked only for being long-lived. If one is taken
down a check fails for the wrong reason — override with an environment variable. There are
**five**, and they are not interchangeable:

| Variable | Used by | What the replacement must be |
|---|---|---|
| `LIVE_VIDEO_A` / `LIVE_VIDEO_B` / `LIVE_VIDEO_C` | `checks/deck-jump.mjs` | any three distinct long-lived public videos |
| `LIVE_VIDEO_CAPTIONS` | `checks/capture.mjs` | a video that genuinely carries captions — an English auto-generated (ASR) track. Without one there is no `/api/timedtext` response for the sniffer to capture, and the checks have nothing to work with |
| `LIVE_VIDEO_LONG_CAPTIONS` | `checks/strip-persists.mjs` | a **long** (15 min+) captioned, ad-supported video. The length is the point, not incidental: a short video only ever gets a pre-roll, and a pre-roll cannot disturb a strip that is not on screen yet. Only a long video carries **mid-roll cue points**, which is where an ad break can start while the viewer is already reading — and where a seek across one can start it on demand. Substitute a three-minute video here and the checks still pass, having quietly stopped testing the interesting half |

The capture one is easy to miss precisely because it matters most. `checks/capture.mjs`
does **not** read `LIVE_VIDEO_A`, so overriding that changes nothing there; and when its
own video has no caption track the check reports a **failure** worded as a product bug —
"the sniffer's auto-enable never picked an ASR track" — which sends the next reader hunting
a sniffer that is working fine. Set `LIVE_VIDEO_CAPTIONS`.
