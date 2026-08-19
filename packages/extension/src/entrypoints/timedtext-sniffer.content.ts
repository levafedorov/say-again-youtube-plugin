// PROTOTYPE: main-world sniffer (response body).
// Runs in the PAGE's JS context (world: 'MAIN') so it can read the player's own
// timedtext response body directly — no re-fetch needed. It forwards the body
// text to the isolated content script via postMessage. No extra permissions.
//
// Step 3 (nav-gap fix): the fetch/XHR patch is installed ONCE per document and
// survives YouTube's SPA navigations, but the isolated content script (its
// postMessage listener + transcript store) is re-created on every /watch
// re-mount. A timedtext response that arrives in that re-mount window used to be
// lost, leaving the new video's strip empty. To close the gap we now BUFFER the
// last json3 body per videoId here in the long-lived MAIN world and REPLAY it on
// request: a freshly-mounted content script asks for the current video's buffered
// transcript, and we answer with exactly the same `timedtext-body` message shape
// it would have received live.
// ── ONE SNIFFER PER DOCUMENT ────────────────────────────────────────────────
//
// Why this guard exists. Since DD-34 the background worker injects this script into the
// YouTube tabs that were ALREADY OPEN when the extension was installed or updated. On an
// UPDATE that lands in a page that already holds a sniffer, and this world is where "already
// holds" is not cleaned up for us: an extension update invalidates the ISOLATED app's
// extension context and WXT's handshake tears its UI down properly, but MAIN-world code is
// PAGE JavaScript. Nothing kills it. This file registers its `window.fetch` replacement, its
// `XMLHttpRequest.prototype` patches and its three `message` handlers directly on the page —
// not through `ctx` — so an invalidated context is INERT for it and every one of them keeps
// running. Injecting a second copy therefore does not replace the first, it stacks on it:
// `fetch` wrapped on top of its own wrapper, two `timedtext-body` messages per response, and —
// the part that reaches the user — TWO `request-auto-captions` handlers whose in-flight guards
// are separate closure `Set`s (`autoEnableInFlight`, below), so one request starts two
// overlapping off→on caption toggles on the same video. Worst interleaving leaves captions off
// while the other loop believes it turned them on: a visible flicker of YouTube's own CC
// button and a strip that fills in only once the retry loop wins.
//
// WHY THIS IS NOT THE PING-GUARD DD-34 REFUSED, which is the objection to answer first. That
// one was the WORKER asking the PAGE "are you already there?" over a messaging channel, and it
// was refused because its failure mode is a false negative — a page still loading has no
// listener yet, answers nothing, and gets injected twice anyway — and because it reintroduces
// a second delivery mechanism for a fact. This is neither. It is the page telling ITSELF,
// synchronously, in the same JavaScript world, with no channel, no listener, no timing window
// and no answer that can be wrong: by the time a second copy of this file runs, the first copy
// either set the property or never existed. DD-34's argument does not reach it.
//
// 1. WHICH INSTANCE WINS, AND WHY THE OLD ONE IS SAFE TO LEAVE RUNNING. The early return means
//    the FIRST sniffer in the document keeps serving, and the newly-injected copy does nothing.
//    That is a claim worth stating so it can be checked, so: this file depends on NOTHING that
//    an extension update takes away. It has no imports. It never touches `browser.*` or
//    `chrome.*` — the only mention of either in the whole file is the comment at
//    `getMoviePlayer` saying it has none. Everything it stands on is page state that an update
//    does not disturb: `location`, `document`, `window.postMessage`/`addEventListener`,
//    `setTimeout`, `ytInitialPlayerResponse`, the `#movie_player` element's own API, and the
//    `origFetch`/`origOpen`/`origSend` references it captured before patching. Its per-video
//    buffer, its patches and its three handlers all keep working indefinitely. So the surviving
//    instance is not a crippled leftover — it is a complete, functioning sniffer, and the tab
//    is strictly better off than before DD-34, when that tab had no sniffer at all until it was
//    reloaded.
//
// 2. THE LIMITATION THE WINNER BEING OLD ACTUALLY COSTS, AND THE ONE THING THAT MUST NOT GO
//    UNNOTICED. Deferring means an already-open tab runs the PREVIOUS version's sniffer against
//    the NEW version's app until the page is reloaded. For a behaviour change inside this file
//    — a retry budget, an ad-wait, a track-picking rule — that is an acceptable staleness: the
//    tab keeps working, just not with today's improvement. For a change to the WINDOW-MESSAGE
//    PROTOCOL between the two worlds it would not be acceptable at all: the old sniffer would
//    answer the new app in a language it no longer speaks, and the symptom is an empty strip
//    with nothing in any log, in every tab that happened to be open during the update. That is
//    the silent-wrong-path failure this project keeps refusing, so the marker does not merely
//    say "a sniffer is here" — it says WHICH PROTOCOL that sniffer speaks, and a copy speaking
//    a different one installs itself instead of deferring.
//
//    ** IF YOU CHANGE THE PROTOCOL, BUMP `SNIFFER_PROTOCOL`. ** The protocol is the seven
//    message types crossing `window.postMessage` between this file and
//    `lib/capture/transcript-source-mainworld-body.ts`: out of here `timedtext-body`,
//    `caption-tracks`, `subtitle-conflict`, `auto-captions-exhausted`; into here
//    `request-timedtext`, `request-caption-tracks`, `request-auto-captions` — their names, their
//    fields, or the meaning of either. Adding a message the new app REQUIRES counts; renaming a
//    field counts; a change confined to this file's internal behaviour does not. The revision is
//    hand-maintained rather than derived, and that is a real weakness — a protocol change that
//    forgets to bump it lands us back in the paragraph above. It is written this way anyway
//    because deriving it honestly would mean hoisting all seven literals into a list this file
//    then reads instead of writing them at their use sites, which is a second definition site
//    for the protocol and would go stale in the same direction for the same reason. The mitigation
//    is placement, not machinery: the protocol cannot be changed without editing THIS file, since
//    this file is the sender of four of the seven messages and the receiver of the other three.
//    And forgetting the bump is never WORSE than having no revision at all — it degrades to the
//    plain "one sniffer wins" guard, so the revision can only help.
//
//    Bumping it costs one CC flicker, on update, in tabs that were already open — the very
//    defect above, deliberately accepted for the one case where the new sniffer genuinely must
//    be the one serving. Visible and transient beats silent and permanent.
//
// 3. THE NAME, AND WHY IT IS NOT MORE ELABORATE. It is one string property on the page's own
//    `window`, which YouTube and every other extension can read and write, so it has to be a
//    name nothing picks by accident: the `__` prefix is the conventional "internal, not yours",
//    and the rest names the owner and the role, which is also what makes it a useful thing to
//    find in a debugger — reading `window.__sayAgainSnifferProtocol` in the console IS the
//    diagnostic for "is a sniffer here, and which one", which is why this file still logs
//    nothing. Three more elaborate shapes were considered and none earns its line.
//    `Symbol.for()` is no less reachable — anyone can call `Symbol.for` with the same key — and
//    buys only that `Object.keys(window)` does not list it. `Object.defineProperty` with
//    `enumerable: false` buys the same and costs a line. A random or per-install suffix is
//    actively wrong: two copies would never recognise each other, which is the entire point.
//    Deliberately NOT namespaced per extension id, and that is a decision rather than an
//    omission: two SayAgain installs in one browser — the store build plus a dev unpacked build,
//    which is the ordinary state of this project's own machine — share the name and so the
//    first one to arrive serves both apps. That is the RIGHT outcome, because both speak the
//    same protocol and cross-talk on `source: 'sayagain-sniffer'` already; it turns two stacked
//    sniffers into one.
//
// A failed write (a frozen `window`) leaves the marker unset and the next injection installs a
// second copy — i.e. it degrades to exactly the behaviour that existed before this guard, which
// is why there is no `try` around it.

/** Which window-message protocol this sniffer speaks. See point 2 above before changing it. */
const SNIFFER_PROTOCOL = 'sayagain-sniffer/1'

/** The page's own `window`, with the one property this file puts on it. */
type SniffedWindow = Window & { __sayAgainSnifferProtocol?: unknown }

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    // FIRST, before any patch and before any listener — see the block comment above. A sniffer
    // speaking THIS protocol is already installed in this document, so leave it serving and do
    // nothing at all; one speaking a different one is replaced by falling through.
    const page = window as unknown as SniffedWindow
    if (page.__sayAgainSnifferProtocol === SNIFFER_PROTOCOL) return
    page.__sayAgainSnifferProtocol = SNIFFER_PROTOCOL

    const isTimedtext = (u: unknown): u is string =>
      typeof u === 'string' && u.includes('/api/timedtext')

    // The timedtext URL carries the video's own `v` param; prefer it over the page
    // URL so a request for video B captured during a fast nav (while location still
    // shows video A) is tagged to B, not A.
    const videoIdOf = (u: string): string => {
      try {
        return new URL(u, location.href).searchParams.get('v') ?? ''
      } catch {
        return ''
      }
    }
    // EXP-01 (AI shadowing): which language the viewer is about to hear, taken from the
    // request that fetched the very text on screen. `tlang` wins when present — it is the
    // TRANSLATED track, so the displayed text is in `tlang` and `lang` is only what it was
    // translated FROM. Empty when the URL carries neither, which downstream reads as
    // "unknown" rather than guessing.
    const langOf = (u: string): string => {
      try {
        const q = new URL(u, location.href).searchParams
        return q.get('tlang') || q.get('lang') || ''
      } catch {
        return ''
      }
    }

    const pageVideoId = (): string => {
      try {
        return new URL(location.href).searchParams.get('v') ?? ''
      } catch {
        return ''
      }
    }

    // Per-video buffer of the last json3 body, bounded so a long session can't
    // retain transcripts for every video ever visited (feasibility §6 memory note).
    const MAX_BUFFERED = 5
    const buffered = new Map<string, { body: string; lang: string }>()
    // Cheap json3 gate: json3 bodies are JSON objects ('{'), XML `fmt` bodies start
    // with '<'. Only buffer json3 so a stale XML body can't clobber a good json3 one.
    const looksJson3 = (b: string): boolean => b.trimStart().startsWith('{')
    // …and only a body that actually carries CUES. parseJson3 reads `events[].segs[].utf8`,
    // so a json3 object with no `segs` anywhere yields an empty transcript — the strip stays
    // blank exactly as if nothing had arrived. Buffering one of those used to satisfy the
    // self-verifying toggle ("a body landed!"), which stopped the retries AND, since DW-71,
    // would leave the skeleton shimmering forever with nothing left to wait for. Treating it
    // as no body at all lets the retry loop run and, if it never improves, reach the honest
    // notice. A substring test on purpose: parsing every body twice, on the page's own
    // thread, to answer a yes/no question is not worth it.
    const hasCues = (b: string): boolean => b.includes('"segs"')
    const remember = (videoId: string, body: string, lang: string): void => {
      if (!videoId || !looksJson3(body) || !hasCues(body)) return
      buffered.delete(videoId) // re-insert to refresh recency (Map keeps insertion order)
      buffered.set(videoId, { body, lang })
      while (buffered.size > MAX_BUFFERED) {
        const oldest = buffered.keys().next().value
        if (oldest === undefined) break
        buffered.delete(oldest)
      }
    }

    const post = (videoId: string, body: string, lang: string): void =>
      window.postMessage(
        { source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body, lang },
        '*',
      )

    const capture = (url: string, body: string): void => {
      if (!body) return
      const videoId = videoIdOf(url) || pageVideoId()
      const lang = langOf(url)
      remember(videoId, body, lang)
      post(videoId, body, lang)
    }

    // Replay channel: a freshly-mounted content script asks for the current video's
    // buffered transcript; we answer if we have it. Same-window postMessage. We only
    // react to the content script's own messages ('sayagain-content'), never our own.
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; videoId?: string }
      if (d?.source !== 'sayagain-content' || d.type !== 'request-timedtext') return
      const videoId = d.videoId || pageVideoId()
      const held = videoId ? buffered.get(videoId) : undefined
      if (held) post(videoId, held.body, held.lang)
    })

    // --- DW-71: does this video carry caption tracks AT ALL? -------------------
    // The honest half of the shimmering-skeleton fix. When no transcript arrived the
    // extension used to say "No subtitles here — turn on subtitles to save phrases",
    // which is a lie on any video that HAS captions and merely failed to hand us a body
    // (DW-70: /api/timedtext answering 200 OK with zero bytes). Telling the two apart
    // needs an answer to "does the SERVER think this video has captions?", and it is
    // needed EARLY — the skeleton covers exactly the window before the player is ready.
    //
    // YouTube writes that answer into the page itself, readable at document_start:
    //   ytInitialPlayerResponse.captions.playerCaptionsTracklistRenderer.captionTracks
    // Deliberately NOT the player's own getOption('captions','tracklist'): it was
    // measured reporting NO tracks on a video whose ytInitialPlayerResponse carried 35
    // (DW-70), so the player API cannot answer this question truthfully.
    //
    // SPA HAZARD: this value belongs to the DOCUMENT, and YouTube navigates without
    // reloading — a stale response describes the PREVIOUS video, which would make the
    // new video shimmer (or not) on the old one's evidence. So every read is checked
    // against `videoDetails.videoId` and answered only for the video that asked, the
    // same tagging discipline the transcript messages use.
    interface InitialPlayerResponse {
      videoDetails?: { videoId?: string }
      captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: unknown } }
    }

    /**
     * How many caption tracks the server declared for `videoId`, or `undefined` when the
     * page still holds a DIFFERENT video's response (an SPA navigation in flight) and the
     * question therefore has no answer yet. `0` is a real answer: genuinely no captions.
     */
    const captionTrackCountFor = (videoId: string): number | undefined => {
      let response: InitialPlayerResponse | undefined
      try {
        response = (window as unknown as { ytInitialPlayerResponse?: InitialPlayerResponse })
          .ytInitialPlayerResponse
      } catch {
        return undefined
      }
      if (!response || typeof response !== 'object') return undefined
      const responseVideoId = response.videoDetails?.videoId
      // A response that names a different video is the previous page's — not an answer.
      // One that names no video at all is accepted: the page is what it is.
      if (typeof responseVideoId === 'string' && responseVideoId !== '' && responseVideoId !== videoId)
        return undefined
      const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks
      return Array.isArray(tracks) ? tracks.length : 0
    }

    const postCaptionTracks = (videoId: string, count: number): void =>
      window.postMessage({ source: 'sayagain-sniffer', type: 'caption-tracks', videoId, count }, '*')

    // After an SPA navigation the new video's player response can land a few hundred ms
    // behind the URL, so poll briefly instead of answering "no captions" from the page we
    // just left. Staying SILENT past the budget is deliberate, and it is the SAFE silence:
    // the isolated side keeps its "unknown", which counts as STILL TRYING, so a page we
    // cannot read shimmers and then reaches the honest notice when the auto-enable attempts
    // run out. It never asserts "No subtitles here" on a guess. Only a POSITIVE answer of
    // zero — which needs a player response we could actually read — says that.
    const CAPTION_TRACKS_MAX_TRIES = 24
    const CAPTION_TRACKS_RETRY_MS = 250

    const answerCaptionTracks = (videoId: string, tries: number): void => {
      // Navigated away mid-poll — the new video's mount asks for itself.
      if (videoId && pageVideoId() !== videoId) return
      const count = captionTrackCountFor(videoId)
      if (count === undefined) {
        if (tries + 1 < CAPTION_TRACKS_MAX_TRIES)
          setTimeout(() => answerCaptionTracks(videoId, tries + 1), CAPTION_TRACKS_RETRY_MS)
        return
      }
      postCaptionTracks(videoId, count)
    }

    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; videoId?: string }
      if (d?.source !== 'sayagain-content' || d.type !== 'request-caption-tracks') return
      const videoId = d.videoId || pageVideoId()
      if (!videoId) return
      answerCaptionTracks(videoId, 0)
    })

    // --- Auto-enable captions + pick the ASR (auto-generated, original-language)
    // track (Variant 1) --------------------------------------------------------
    // The isolated content script cannot call the page's `#movie_player` JS methods
    // (it lives in the ISOLATED world), so the caption-enable logic runs HERE in the
    // MAIN world and is triggered by a `request-auto-captions` message — mirroring
    // the replay channel above. The player is turned ON with its ORIGINAL-language
    // ASR track so our strip always has a per-word (karaoke) transcript without the
    // user ever clicking CC. Translation happens later, on the capture card — never
    // on the strip — so we deliberately pick the ASR original track, not a
    // translated one.
    //
    // The `#movie_player` element exposes YouTube's undocumented player API:
    //   getOption('captions','tracklist',{includeAsr:true}) → CaptionTrack[]
    //   setOption('captions','track', trackObject)          → select/enable a track
    //   loadModule('captions')                              → load the caption engine
    // An ASR track carries `kind:'asr'`; manual tracks have no such kind. If there is
    // no ASR track we enable the first/default track instead (line-level karaoke).
    interface CaptionTrack {
      kind?: string
      languageCode?: string
      [k: string]: unknown
    }
    type PlayerApi = HTMLElement & {
      getOption?: (module: string, option: string, args?: unknown) => unknown
      setOption?: (module: string, option: string, value: unknown) => void
      loadModule?: (module: string) => void
      // Undocumented: returns the CURRENTLY SELECTED audio track. Shape is
      // version-unstable, so getCurrentAudioLanguage() below reads it defensively.
      getAudioTrack?: () => unknown
    }

    const getMoviePlayer = (): PlayerApi | null => {
      const el = document.getElementById('movie_player') as PlayerApi | null
      // The API methods only exist once the player script has upgraded the element.
      if (el && typeof el.getOption === 'function' && typeof el.setOption === 'function') return el
      return null
    }

    // --- Detect the language of the CURRENTLY PLAYING audio track ---------------
    // A multi-audio video (original + dubs) has several ASR caption tracks — one per
    // audio-track language. We must pick the ASR track whose language MATCHES what the
    // user is HEARING, otherwise the karaoke strip runs a different language than the
    // audio. YouTube's audio-track API is undocumented and its object shape drifts
    // between player versions, so every read below is best-effort and any failure /
    // unknown shape returns `undefined` — which makes pickAsrTrack fall back to the
    // previous "first ASR" behavior (single-audio videos are therefore untouched).

    // BCP-47-ish language tag: en, en-US, pt-BR, zh-Hans, ...
    const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/
    // YouTube's audio track carries its language in an id shaped `<lang>.<n>` — e.g.
    // "en-US.4" (original) or "ar.10" (auto-dub) — nested under an OBFUSCATED key that
    // drifts between player versions (seen as `fz`). We match the VALUE pattern, not the
    // key, so a minifier rename can't break it. Verified live on a real multi-audio video
    // (getAudioTrack() has NO top-level languageCode; the readable code lives only here).
    const AUDIO_TRACK_ID_RE = /"([a-z]{2,3}(?:-[A-Za-z0-9]+)?)\.\d+"/

    // Source A: extract the language code from the getAudioTrack() object.
    const langFromAudioTrackObj = (t: unknown): string | undefined => {
      if (!t || typeof t !== 'object') return undefined
      const o = t as Record<string, unknown>
      // A clean field if a (future) player version exposes one.
      for (const k of ['languageCode', 'lang', 'languageName']) {
        const v = o[k]
        if (typeof v === 'string' && LANG_RE.test(v)) return v
      }
      // Otherwise the `<lang>.<n>` audio-track id. NOTE: do NOT fall back to scanning the
      // whole object for `lang=` — the nested caption-track URLs carry `&lang=en&`, which
      // would misreport the CAPTION language as the AUDIO language (that bug picked "en"
      // for every audio track, dub or not).
      try {
        const m = JSON.stringify(o).match(AUDIO_TRACK_ID_RE)
        if (m) return m[1]
      } catch {
        /* ignore — fall through to undefined */
      }
      return undefined
    }

    // Source B: fall back to the page-level player response, mapping the audio track to
    // its caption track. Well-documented shape, but describes the DEFAULT audio track
    // (fine for "select at start"; we don't chase mid-video audio switches).
    const audioLangFromInitialResponse = (activeId?: unknown): string | undefined => {
      try {
        const r = (window as unknown as { ytInitialPlayerResponse?: Record<string, unknown> })
          .ytInitialPlayerResponse
        const renderer = (
          r?.captions as { playerCaptionsTracklistRenderer?: Record<string, unknown> } | undefined
        )?.playerCaptionsTracklistRenderer
        const audio = renderer?.audioTracks as
          | Array<Record<string, unknown>>
          | undefined
        const caps = renderer?.captionTracks as Array<{ languageCode?: string }> | undefined
        if (!Array.isArray(audio) || !Array.isArray(caps)) return undefined
        const defaultIdx =
          typeof renderer?.defaultAudioTrackIndex === 'number'
            ? (renderer.defaultAudioTrackIndex as number)
            : 0
        const at =
          (activeId != null &&
            audio.find((a) => a?.id === activeId || a?.audioTrackId === activeId)) ||
          audio[defaultIdx] ||
          audio[0]
        const indices = at?.captionTrackIndices as number[] | undefined
        const capIdx =
          indices?.[0] ?? (at?.defaultCaptionTrackIndex as number | undefined)
        const code = capIdx != null ? caps[capIdx]?.languageCode : undefined
        return typeof code === 'string' ? code : undefined
      } catch {
        return undefined
      }
    }

    const getCurrentAudioLanguage = (player: PlayerApi): string | undefined => {
      let track: unknown
      try {
        track = player.getAudioTrack?.()
      } catch {
        /* ignore — undocumented API */
      }
      const direct = langFromAudioTrackObj(track)
      if (direct) return direct
      const activeId =
        track && typeof track === 'object'
          ? ((track as Record<string, unknown>).id ??
            (track as Record<string, unknown>).audioTrackId)
          : undefined
      return audioLangFromInitialResponse(activeId)
    }

    const baseLang = (c?: string): string => (c ?? '').toLowerCase().split('-')[0]

    // Videos for which the ASR fall-through below has already been announced. The fact
    // is "this video's captions may not match its audio" — one per video, however many
    // times App.vue re-asks for auto-captions across YouTube's hydration and ad
    // remounts (SRS §4.19, `subtitle_conflict_detected`).
    const asrMismatchAnnounced = new Set<string>()

    /**
     * SRS §4.19 — `subtitle_conflict_detected`, kind `asr_track_mismatch`.
     *
     * This script runs in the MAIN world, which has no `browser.*` messaging and
     * therefore cannot call `track` (DD-32). It posts over the SAME window channel that
     * already carries the transcript body and the caption-availability answers — no new
     * boundary — and the ISOLATED side raises the event.
     */
    const announceAsrMismatch = (videoId: string) => {
      if (!videoId || asrMismatchAnnounced.has(videoId)) return
      asrMismatchAnnounced.add(videoId)
      window.postMessage(
        {
          source: 'sayagain-sniffer',
          type: 'subtitle-conflict',
          kind: 'asr_track_mismatch',
          videoId,
        },
        '*',
      )
    }

    const pickAsrTrack = (
      tracklist: CaptionTrack[],
      audioLang?: string,
      // Called at the multi-audio fall-through below, where the track we are about to
      // select may not be the language actually being spoken. Optional, so the picking
      // logic itself stays free of the reporting.
      onAmbiguous?: () => void,
    ): CaptionTrack | undefined => {
      if (!Array.isArray(tracklist) || tracklist.length === 0) return undefined
      const asr = tracklist.filter((t) => t?.kind === 'asr')
      // No ASR: fall back to the first/default (manual) track — line-level karaoke.
      if (asr.length === 0) return tracklist[0]
      // Single audio (one ASR track): unchanged behavior — don't even read the audio API.
      if (asr.length === 1) return asr[0]
      // Multi-audio: prefer the ASR track whose language matches the current audio.
      if (audioLang) {
        const want = audioLang.toLowerCase()
        const exact = asr.find((t) => (t.languageCode ?? '').toLowerCase() === want)
        if (exact) return exact
        const base = asr.find((t) => baseLang(t.languageCode) === baseLang(audioLang))
        if (base) return base
      }
      // Audio language unknown or no match → first ASR (previous behavior). This is
      // the fall-through counted as `asr_track_mismatch` (SRS §4.19): more than one ASR
      // track exists and none could be tied to the audio actually playing, so the captions
      // being drawn may not be the language being spoken. Naturally rare — a single-audio video never reaches
      // here — which is what makes it worth counting rather than noise.
      onAmbiguous?.()
      return asr[0]
    }

    // Bounded retry: at mount the player element may not be upgraded yet, or the
    // caption module may still be populating its tracklist. Poll a limited number of
    // times, then give up (a video with genuinely no captions leaves the strip empty
    // and native captions on — the Option-A floor). ~6s worst case.
    const AUTO_CAPTIONS_MAX_TRIES = 24
    const AUTO_CAPTIONS_RETRY_MS = 250
    // Gap between turning the caption track OFF and back ON when we force a fresh
    // timedtext fetch (see the off→on toggle below). One tick is enough for YouTube
    // to treat it as a genuine track change and re-request the body.
    const AUTO_CAPTIONS_TOGGLE_MS = 60

    // While a YouTube ad is on screen the player's caption state — its tracklist, its
    // current track, and the CC button — belongs to the AD, not the real video. Touching
    // captions now would (1) select the AD's language track, which then lingers on the real
    // video once the ad ends (e.g. a Czech ad on an English video → subtitles stuck Czech),
    // and (2) flip the CC button off→on repeatedly, because the real video's timedtext body
    // never lands during the ad so the self-verifying toggle keeps retrying — a visible
    // flicker. So auto-enable HOLDS OFF until the ad ends. YouTube stamps these classes on
    // #movie_player for the whole ad (pre/mid/post-roll); mirror the isolated adapter's
    // isAdPlaying signal here in the MAIN world.
    const AD_PLAYER_CLASSES = ['ad-showing', 'ad-interrupting']
    const adShowing = (): boolean => {
      const el = document.getElementById('movie_player')
      return !!el && AD_PLAYER_CLASSES.some((c) => el.classList.contains(c))
    }
    // Ad breaks can be long (a 15-30s pre-roll, or back-to-back mid-rolls), so the ad-wait
    // gets its OWN generous budget, kept SEPARATE from the tracklist-retry tries below so a
    // long ad never exhausts them: ~120s (480 × AUTO_CAPTIONS_RETRY_MS) before we give up.
    const AUTO_CAPTIONS_MAX_AD_WAITS = 480
    // Videos with a force-fetch toggle currently in progress (retry loop polling for
    // the player, or the off→on gap pending). SHORT in-flight guard only: it stops a
    // duplicate `request-auto-captions` within the SAME mount from starting a second
    // overlapping toggle/loop, and is cleared when the force-fetch loop resolves (a
    // json3 body lands, or the bounded retries are exhausted). We deliberately do NOT
    // keep a persistent once-per-session-per-video set anymore: that made a cached
    // RE-VISIT skip the toggle, so YouTube served the caption track from memory cache,
    // no /api/timedtext fetch fired, the sniffer saw nothing, and the strip stayed
    // empty. Instead the force-fetch runs on EVERY mount but self-gates on the buffer:
    // it toggles only when this video's body is ABSENT (hard refresh, or a re-visit
    // after buffer eviction), and skips silently when the buffer still has it (a recent
    // re-visit — the replay fills the strip with no flicker). App.vue issues the request
    // once per mount (not per frame), so this guard is all the dedup we need.
    const autoEnableInFlight = new Set<string>()

    // --- DW-71: telling the isolated side we have STOPPED trying ---------------
    // The skeleton shimmers while a transcript may still land. An endless shimmer is its
    // own lie, so the moment the auto-enable runs out of attempts with nothing to show
    // for it, we say so and the client falls back to the plain notice. Every place the
    // loop stops funnels through exactly one of these two, so a future early-return
    // cannot quietly leave the skeleton spinning forever:
    //   • abandonAutoEnable — we stopped for a reason that is NOT failure: the video's
    //     body is already in hand, or the user navigated away (in which case the next
    //     video's mount starts its own attempt, and announcing exhaustion here would
    //     poison the page we are about to open).
    //   • giveUpAutoEnable  — we stopped because we ran out of attempts. Only reported
    //     when no usable body ever landed; a give-up WITH one buffered is a success.
    const abandonAutoEnable = (videoId: string): void => {
      autoEnableInFlight.delete(videoId)
    }
    const giveUpAutoEnable = (videoId: string): void => {
      autoEnableInFlight.delete(videoId)
      if (buffered.has(videoId)) return
      window.postMessage(
        { source: 'sayagain-sniffer', type: 'auto-captions-exhausted', videoId },
        '*',
      )
    }

    // After issuing an off→on toggle, wait this long for the player to actually fetch
    // the timedtext body (sniffer → `buffered`). A SINGLE toggle silently no-ops on a
    // COLD player — loadModule('captions') is async and the caption engine isn't ready
    // to issue a network request yet — so on a hard page refresh the toggle fires into
    // the void, no /api/timedtext is requested, and the strip stays empty (it happened
    // to win the race ~1/10). SPA nav and a manual CC click hit a WARM player, which is
    // why those always captured. Rather than guess when the engine is "ready", we watch
    // the ACTUAL success signal — a json3 body landing in `buffered` for this video —
    // and re-toggle until it does, bounded. Each retry costs one brief caption flicker;
    // on a warm player attempt 0 succeeds and there is no retry.
    const AUTO_CAPTIONS_VERIFY_MS = 700
    const AUTO_CAPTIONS_TOGGLE_RETRIES = 6

    // Self-verifying force-fetch. Replicates the user's manual off→on track toggle to
    // make YouTube re-request the timedtext body, then confirms a body actually landed
    // and retries if it didn't. Clears the in-flight guard when it resolves.
    const forceFreshFetch = (videoId: string, track: CaptionTrack, attempt: number): void => {
      // Navigated away — the new video's mount issues its own request.
      if (videoId && pageVideoId() !== videoId) {
        abandonAutoEnable(videoId)
        return
      }
      // Already have this video's json3 body (a live fetch, a prior toggle, or a still
      // warm buffer from an earlier visit this session): no FETCH needed — the buffer
      // replay fills the strip with no toggle and no caption flicker. But still turn
      // captions ON (a plain re-select of the chosen ASR track, NOT an off→on toggle)
      // so the strip shows by DEFAULT on this re-visit: the client now gates the strip
      // on the native CC button's state (so a manual "off" is honored), and Variant 1
      // means every video opens with subtitles on. Enabling a cached track issues no
      // network request, so this is silent. The force-fetch toggle below only runs when
      // the body is genuinely absent (hard refresh, or a re-visit after buffer eviction).
      if (buffered.has(videoId)) {
        const p = getMoviePlayer()
        try {
          p?.setOption?.('captions', 'track', track)
        } catch {
          /* ignore — leave native captions to YouTube if the API rejects */
        }
        abandonAutoEnable(videoId)
        return
      }
      const player = getMoviePlayer()
      // Off: clear the caption track.
      try {
        player?.setOption?.('captions', 'track', {})
      } catch {
        /* ignore — leave native captions to YouTube if the API rejects */
      }
      setTimeout(() => {
        if (videoId && pageVideoId() !== videoId) {
          abandonAutoEnable(videoId)
          return
        }
        // On: re-select the ASR track. YouTube treats off→on as a genuine change and
        // re-requests the timedtext body → sniffer captures it → `buffered` → strip.
        const p = getMoviePlayer()
        try {
          p?.setOption?.('captions', 'track', track)
        } catch {
          /* ignore */
        }
        // Verify the body actually landed; if not, the toggle no-op'd on a cold engine
        // — try again up to the bound, else give up (video with no captions → strip
        // stays empty, native captions on: the Option-A floor).
        setTimeout(() => {
          if (buffered.has(videoId)) {
            abandonAutoEnable(videoId)
            return
          }
          // Navigating away is NOT exhaustion (DW-71) — split out of the retry condition
          // so the two stops are told apart, otherwise leaving a video would announce
          // "no captions here" for a page nobody is on any more.
          if (pageVideoId() !== videoId) {
            abandonAutoEnable(videoId)
            return
          }
          if (attempt + 1 < AUTO_CAPTIONS_TOGGLE_RETRIES) {
            forceFreshFetch(videoId, track, attempt + 1)
          } else {
            giveUpAutoEnable(videoId)
          }
        }, AUTO_CAPTIONS_VERIFY_MS)
      }, AUTO_CAPTIONS_TOGGLE_MS)
    }

    const autoEnableCaptions = (videoId: string, tries: number, adWaits = 0): void => {
      // The user navigated away mid-retry — abandon this loop; the new video's mount
      // will issue its own request.
      if (videoId && pageVideoId() !== videoId) {
        abandonAutoEnable(videoId)
        return
      }
      // Hold off entirely while an ad is playing — act only on the REAL video's caption
      // state (see AD_PLAYER_CLASSES). Poll on the SEPARATE ad-wait budget so a long ad
      // break doesn't burn the tracklist-retry tries; give up if the ad flag never clears.
      if (adShowing()) {
        if (adWaits + 1 < AUTO_CAPTIONS_MAX_AD_WAITS) {
          setTimeout(() => autoEnableCaptions(videoId, tries, adWaits + 1), AUTO_CAPTIONS_RETRY_MS)
        } else {
          giveUpAutoEnable(videoId)
        }
        return
      }
      const retry = (): void => {
        if (tries + 1 < AUTO_CAPTIONS_MAX_TRIES) {
          setTimeout(() => autoEnableCaptions(videoId, tries + 1), AUTO_CAPTIONS_RETRY_MS)
        } else {
          giveUpAutoEnable(videoId)
        }
      }
      const player = getMoviePlayer()
      if (!player) {
        retry()
        return
      }
      // Ensure the caption engine is loaded so ASR tracks appear in the list even
      // when the user never clicked CC.
      try {
        player.loadModule?.('captions')
      } catch {
        /* ignore — some builds auto-load; setOption below still enables */
      }
      let tracklist: CaptionTrack[] = []
      try {
        tracklist =
          (player.getOption?.('captions', 'tracklist', { includeAsr: true }) as CaptionTrack[]) ?? []
      } catch {
        tracklist = []
      }
      if (tracklist.length === 0) {
        // Player ready but tracklist not populated yet (module still loading) — or
        // the video truly has no captions. Retry; on timeout we simply stop.
        retry()
        return
      }
      // Read the current audio-track language so a multi-audio video selects the ASR
      // subtitle that matches what the user hears (best-effort; undefined → first ASR).
      let audioLang: string | undefined
      try {
        audioLang = getCurrentAudioLanguage(player)
      } catch {
        audioLang = undefined
      }
      const picked = pickAsrTrack(tracklist, audioLang, () => announceAsrMismatch(videoId))
      if (!picked) {
        giveUpAutoEnable(videoId)
        return
      }
      // Force the ORIGINAL spoken language: clear any translation. YouTube auto-translates
      // captions to the viewer's preferred subtitle language (account/locale) — e.g. an
      // English ASR served as `lang=en&tlang=ar` → the strip shows Arabic though the audio
      // is English. Our strip is for the ORIGINAL words (language learning), never a
      // machine translation. Selecting the track with translationLanguage:null makes YouTube
      // fetch the untranslated body (verified live: the timedtext request drops `tlang`).
      const track: CaptionTrack = { ...picked, translationLanguage: null }
      // Player + tracklist are ready; hand off to the self-verifying force-fetch. It
      // replicates the user's manual off→on toggle to make YouTube re-request the
      // timedtext body (merely re-selecting a cached/already-on track issues NO network
      // request, so the sniffer would see nothing), then confirms a body actually
      // landed and retries if the engine was still cold. It also clears the in-flight
      // guard when it resolves. Keeping the guard set until then stops a duplicate
      // request in THIS mount from starting a parallel toggle loop.
      forceFreshFetch(videoId, track, 0)
    }

    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; videoId?: string }
      if (d?.source !== 'sayagain-content' || d.type !== 'request-auto-captions') return
      const videoId = d.videoId || pageVideoId()
      if (!videoId) return
      // Skip ONLY if a toggle/loop for this video is already in progress in THIS mount
      // (no persistent once-per-session skip) — so opening or RE-VISITING the video
      // always forces a fresh /api/timedtext the sniffer can catch.
      if (autoEnableInFlight.has(videoId)) return
      autoEnableInFlight.add(videoId)
      autoEnableCaptions(videoId, 0)
    })

    const origFetch = window.fetch
    window.fetch = function (this: unknown) {
      const input = arguments[0]
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request)?.url
      const promise = origFetch.apply(this, arguments as unknown as Parameters<typeof fetch>)
      if (isTimedtext(url)) {
        promise
          .then((res) => res.clone().text())
          .then((t) => capture(url as string, t))
          .catch(() => {
            /* ignore */
          })
      }
      return promise
    }

    const origOpen = XMLHttpRequest.prototype.open
    const origSend = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.open = function (
      this: XMLHttpRequest & { __sa?: boolean; __saUrl?: string },
    ) {
      try {
        const url = arguments[1]
        const u = typeof url === 'string' ? url : url instanceof URL ? url.href : ''
        this.__sa = isTimedtext(u)
        this.__saUrl = this.__sa ? u : ''
      } catch {
        this.__sa = false
        this.__saUrl = ''
      }
      return origOpen.apply(this, arguments as unknown as Parameters<XMLHttpRequest['open']>)
    }
    XMLHttpRequest.prototype.send = function (
      this: XMLHttpRequest & { __sa?: boolean; __saUrl?: string },
    ) {
      if (this.__sa) {
        this.addEventListener('load', () => {
          try {
            if (this.responseText) capture(this.__saUrl ?? '', this.responseText)
          } catch {
            /* ignore */
          }
        })
      }
      return origSend.apply(this, arguments as unknown as Parameters<XMLHttpRequest['send']>)
    }
  },
})
