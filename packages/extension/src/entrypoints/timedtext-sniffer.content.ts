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
export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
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
    const buffered = new Map<string, string>()
    // Cheap json3 gate: json3 bodies are JSON objects ('{'), XML `fmt` bodies start
    // with '<'. Only buffer json3 so a stale XML body can't clobber a good json3 one.
    const looksJson3 = (b: string): boolean => b.trimStart().startsWith('{')
    const remember = (videoId: string, body: string): void => {
      if (!videoId || !looksJson3(body)) return
      buffered.delete(videoId) // re-insert to refresh recency (Map keeps insertion order)
      buffered.set(videoId, body)
      while (buffered.size > MAX_BUFFERED) {
        const oldest = buffered.keys().next().value
        if (oldest === undefined) break
        buffered.delete(oldest)
      }
    }

    const post = (videoId: string, body: string): void =>
      window.postMessage({ source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body }, '*')

    const capture = (url: string, body: string): void => {
      if (!body) return
      const videoId = videoIdOf(url) || pageVideoId()
      remember(videoId, body)
      post(videoId, body)
    }

    // Replay channel: a freshly-mounted content script asks for the current video's
    // buffered transcript; we answer if we have it. Same-window postMessage. We only
    // react to the content script's own messages ('sayagain-content'), never our own.
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; videoId?: string }
      if (d?.source !== 'sayagain-content' || d.type !== 'request-timedtext') return
      const videoId = d.videoId || pageVideoId()
      const body = videoId ? buffered.get(videoId) : undefined
      if (body) post(videoId, body)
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

    const pickAsrTrack = (
      tracklist: CaptionTrack[],
      audioLang?: string,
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
      // Audio language unknown or no match → first ASR (previous behavior).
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
        autoEnableInFlight.delete(videoId)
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
        autoEnableInFlight.delete(videoId)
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
          autoEnableInFlight.delete(videoId)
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
            autoEnableInFlight.delete(videoId)
            return
          }
          if (attempt + 1 < AUTO_CAPTIONS_TOGGLE_RETRIES && pageVideoId() === videoId) {
            forceFreshFetch(videoId, track, attempt + 1)
          } else {
            autoEnableInFlight.delete(videoId)
          }
        }, AUTO_CAPTIONS_VERIFY_MS)
      }, AUTO_CAPTIONS_TOGGLE_MS)
    }

    const autoEnableCaptions = (videoId: string, tries: number, adWaits = 0): void => {
      // The user navigated away mid-retry — abandon this loop; the new video's mount
      // will issue its own request.
      if (videoId && pageVideoId() !== videoId) {
        autoEnableInFlight.delete(videoId)
        return
      }
      // Hold off entirely while an ad is playing — act only on the REAL video's caption
      // state (see AD_PLAYER_CLASSES). Poll on the SEPARATE ad-wait budget so a long ad
      // break doesn't burn the tracklist-retry tries; give up if the ad flag never clears.
      if (adShowing()) {
        if (adWaits + 1 < AUTO_CAPTIONS_MAX_AD_WAITS) {
          setTimeout(() => autoEnableCaptions(videoId, tries, adWaits + 1), AUTO_CAPTIONS_RETRY_MS)
        } else {
          autoEnableInFlight.delete(videoId)
        }
        return
      }
      const retry = (): void => {
        if (tries + 1 < AUTO_CAPTIONS_MAX_TRIES) {
          setTimeout(() => autoEnableCaptions(videoId, tries + 1), AUTO_CAPTIONS_RETRY_MS)
        } else {
          autoEnableInFlight.delete(videoId)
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
      const picked = pickAsrTrack(tracklist, audioLang)
      if (!picked) {
        autoEnableInFlight.delete(videoId)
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
