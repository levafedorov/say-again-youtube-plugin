> **Historical as a spike — the verdict below was acted on and shipped.** The design it
> cleared is `docs/mvp/dd.md` DD-27 (relay page, A-21 in `docs/mvp/srs.md` §8), the
> trade-off is `docs/mvp/considerations.md` T-65, and the code is Story 12.4
> (`packages/extension/src/lib/review/embedded-player.ts`,
> `packages/backend/src/http/routes/review-player.ts`). **Still load-bearing, not merely
> archival:** `dd.md` §9 does not repeat this note's re-check triggers, it delegates to
> them — so this file is where you look before deciding the relay can be removed or that
> YouTube's embed behavior has changed. Cite DD-27 / A-21 / T-65 for the decision; cite
> this file for the measurements and the triggers.

Updated: 2026-07-31

# Review card's embedded player — Feasibility Spike

**Question (Epic 12, DD-27 draft):** can a review card carry its **own** YouTube IFrame player, so a
review session can play cards from several different videos back-to-back without navigating or
reloading the host YouTube page?

**Method:** live probes against real `youtube.com` and real `www.youtube.com/embed`, driven through a
throwaway MV3 extension and Playwright persistent contexts. No repository code was written — per
DEV_RULES §8 only this findings document merges. Every number below is observed, not inferred.

**Verdict up front: CONDITIONAL-GO.** The direct approach is dead, but the design survives intact via
a one-line-of-HTML relay page served from an ordinary https origin (our backend). See §5.

---

## 1. The acceptance bar (written before the probes ran)

Go required all of 1–4; 5–7 could downgrade to conditional-go.

1. The `/embed` iframe loads at all when injected into `youtube.com` from a content-script context.
2. It reaches `PLAYING` with audio (autoplay policy).
3. The raw `postMessage` IFrame-API bridge works across an **open shadow root** (we cannot use
   YouTube's `iframe_api` script loader from a content script).
4. Seek accuracy is within the ±1 s the project already accepts elsewhere.
5. No audio overlap with, and no disturbance of, the host page's own player.
6. Ads inside the embed do not destroy the "listen first" moment.
7. Card-to-card switch cost and memory over a session stay acceptable.

---

## 2. What passed

**Bar 1 — the iframe loads.** Injecting
`https://www.youtube.com/embed/<id>?enablejsapi=1&start=<t>&autoplay=1` into an **open shadow root**
inside a `youtube.com` document loads normally: the `load` event fires at ~600–950 ms and the frame
is reachable.

`youtube.com`'s document CSP was captured directly and is **not** a constraint here:

```
Content-Security-Policy: require-trusted-types-for 'script'
```

There is **no `frame-src` / `child-src` directive at all** — YouTube does not restrict what its pages
may frame. (It does enforce Trusted Types, which blocks `iframe.srcdoc` assignment from an injected
script; `iframe.src` is unaffected. Worth remembering for any future in-page frame work.)

**Bar 3 — the bridge works across the shadow boundary.** The hand-rolled protocol
(`postMessage({event:'listening', id, channel:'widget'})` → `initialDelivery`, `onReady`,
`onStateChange`, `onError`) is received correctly from inside an open shadow root, first event at
~1.3 s. `initialDelivery` carries the full info payload (`playerState`, `currentTime`, `duration`,
`muted`, `volume`, `videoStats`, …). **No `iframe_api` script injection into the page is needed.**

**Bar 4 — seek is accurate.** With `?start=8`, a working embed reports `currentTime` of
**8.004 / 8.012 / 8.017 / 8.019 s** across runs — an error of milliseconds, far inside the ±1 s the
capture/replay ACs already accept. The integer-only limitation of `start=` is real but irrelevant at
this tolerance; a post-`onReady` `seekTo(t, true)` remains available for fractional precision.

---

## 3. What failed — and this is the finding

**The embed refuses to play when its immediate parent document is `youtube.com` itself.**

| Parent document of the `/embed` frame | Result |
|---|---|
| `https://www.youtube.com/watch?v=…` (shadow root, content-script style) | `onReady`, then **`onError: 152`** — never plays |
| `https://www.youtube.com/` (home feed) | `onReady`, then **`onError: 152`** — never plays |
| `https://www.youtube-nocookie.com/embed/…` under a `youtube.com` parent | **`onError: 152`** — same |
| `chrome-extension://<id>/probe.html` **nested inside** a `youtube.com` page | `onReady`, then **`onError: 153`** |
| `chrome-extension://<id>/probe.html` as a **top-level tab** | `onReady`, then **`onError: 153`** |
| `https://example.com` (ordinary third-party https, top-level) | **plays** — `PLAYING`, `currentTime` advances |

Control experiments rule out the obvious confounders:

- **Not automation/bot detection.** The identical probe, in the identical browser session, plays fine
  from `https://example.com` while failing from `youtube.com`. Same video, same flags, same profile.
- **Not the video.** `jNQXAC9IVRw` ("Me at the zoo") is embeddable and plays to completion
  (state `0` at `t = 19.02`) from an ordinary https origin.
- **Not the shadow root.** The bridge and `onReady` work identically in both the passing and failing
  cases; only playback is refused.
- **Not a parameter we forgot.** From an extension page, all of `plain`, `origin=<ext origin>`, and
  `youtube-nocookie.com` return `153`. There is no known lever that clears it.

**Error codes.** `152` and `153` are not in YouTube's public `onError` list (2, 5, 100, 101, 150).
Observationally: **`152` = the embedder is `youtube.com` itself**, **`153` = the embedder has no
ordinary web origin** (a `chrome-extension://` document sends no usable referrer). Both must be
treated as "playback refused" by our fallback path, alongside the documented 101/150.

**Consequence:** bar 2 fails outright for every surface the extension can host by itself. Neither the
in-page card nor a standalone extension page (the obvious plan-B "review opens in its own tab") can
play a YouTube embed. *This kills the naive DD-27 and the naive fallback simultaneously.*

---

## 4. The mechanism — and why it leaves a door open

The two distinct error codes are the clue: the check is on the **immediate parent document's origin**,
not on the top-level page. The decisive probe:

> A frame served from an ordinary third-party https origin, **nested inside a real `youtube.com`
> page**, embedding the player inside itself.

Result: **it plays.** `PLAYING` reached on three of three URL variants, `currentTime` advancing
(8.23 → 9.13 s across the sample), no error. Frame tree at that moment:

```
https://www.youtube.com/                     ← top-level (host page)
  └─ https://example.com/probe2.html         ← ordinary https origin (the relay)
       └─ https://www.youtube.com/embed/…    ← plays
```

So the top-level being `youtube.com` is **not** the problem. Only the direct parent's origin matters.

*(Two intermediate attempts failed for harness reasons, not product reasons, and are recorded so
nobody repeats them: an `http://localhost` relay frame is blocked as mixed content inside an https
page, and a self-signed `https://localhost` relay frame is blocked by the subframe certificate check
even with `--ignore-certificate-errors`. Neither tells us anything about YouTube's behaviour; the
`https://example.com` probe above is the one that answers the question.)*

---

## 5. Verdict: CONDITIONAL-GO

**Go, on one condition: the plugin must serve a small relay page from an ordinary https origin —
our own backend.** The review card frames that page; the page frames the YouTube player and relays
commands and events. Everything the mockup shows is then achievable unchanged: the card plays its own
moment, and consecutive cards from different videos play back-to-back with no host-page navigation
and no reload.

What this costs, stated plainly so it is not discovered later:

- The backend gains one static route (a page + a tiny script). It is the first UI asset the backend
  has ever served.
- **Audio in review now depends on our server being reachable.** The video still streams from
  YouTube; it is the ~2 KB relay page that comes from us. When it cannot be fetched, the card must
  fall back to text-only — the same path as offline and as an unavailable video.
- One extra `postMessage` hop: extension ⇄ relay ⇄ player. The relay must validate message origins in
  both directions and must expose nothing except play / pause / seek / loop / state.
- The dev and e2e setups must serve the relay too (the e2e fake backend gets the route, with a local
  stub player so tests never touch real YouTube).

**Bars 5–7 were not measured** — they are downstream of a working player, and no configuration
available to the extension alone produced one. They move into story 12.4 as implementation checks
once the relay exists: host-player pause and audio overlap, keyboard focus stealing, ads inside the
embed, card-switch latency, and memory across a 20-card session (NFR5's 50 MB budget).

**If the relay is ever unavailable or is rejected later**, the recorded fallback stands: the session
plays only cards belonging to the currently-open video through the host page's own player, every
other card renders text-only, and cross-video sessions move to the target stage with the library
page. Story 12.2 is deliberately built to work with no player at all, so that fallback costs nothing
but reach.

## 6. Re-check triggers

These are YouTube's own policies and can change without notice:

- The `152` / `153` behaviour is undocumented. If a future YouTube change makes the direct embed work,
  the relay becomes removable — re-run §3's table to find out.
- Conversely, if YouTube starts refusing unknown embedder origins generally, the relay stops working
  and the fallback in §5 becomes the shipped behaviour. This belongs in the deferred canary-test plan
  (DD-11) alongside the other real-YouTube checks.
