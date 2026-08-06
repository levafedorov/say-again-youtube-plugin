/**
 * `item C1` of `batch/fresh-install` — the half of DD-34 that only exists because of DD-34: the
 * MAIN-world sniffer must survive being injected into a page that already has one.
 *
 * WRITTEN WITHOUT READING `timedtext-sniffer.content.ts` (DEV_RULES §13.6). The module is
 * *evaluated* and its behaviour observed; its source was never opened. Everything asserted comes
 * from DD-34's idempotence paragraph, and the page surface below was discovered the same way the
 * e2e harness discovered it — by recording what the script reaches for
 * (`e2e/pages/youtube-watch-player-multiaudio.html` documents the same player API, and
 * `e2e/auto-captions.spec.ts` drives it the same way this file does).
 *
 * WHAT GOES WRONG WITHOUT THE GUARD, in the user's terms. Chrome updates the extension while a
 * YouTube video is open. The worker injects both content scripts into that tab (DD-34). For the
 * isolated app that is safe: WXT's own single-instance handshake invalidates the old context and
 * tears its interface down. The sniffer is not reached by that handshake at all — MAIN-world code is
 * the *page's* JavaScript, an update does not kill it, and it registers nothing on
 * `ctx.onInvalidated`. So the second copy wraps the first. The duplicate transcript messages are
 * harmless; the in-flight guard is not — it is a closure `const` inside `main()`, so two instances
 * hold two separate guards, both answer the same `request-auto-captions`, and two off→on caption
 * toggle loops run against one video. What the user sees is YouTube's own CC button flickering, and
 * possibly a strip that fills in only once one loop's retries win. Nothing errors.
 *
 * SO THE SUBJECT HERE IS "A SECOND EVALUATION CHANGES NOTHING", and it is asserted as a comparison
 * rather than against magic numbers: the same fake page, driven identically, once with one
 * evaluation of the sniffer and once with two. The retry behaviour of the caption toggle is not the
 * subject and is deliberately not pinned — only that two evaluations do not produce more of it than
 * one. Timers are faked so the two runs get the same simulated time and the comparison is exact.
 *
 * WHAT THIS FILE DELIBERATELY DOES NOT NAME. Not the marker's variable, not where on `window` it
 * sits, not its value. Those are the implementation's to choose; a test that named them would go red
 * on a rename and green on a marker that does not work. What is asserted is only what the page can
 * observe: one wrapper on `fetch`, one set of listeners, one toggle loop.
 *
 * WHY IT IS NOT FILED BESIDE THE ENTRYPOINT. WXT reads EVERY file in `src/entrypoints/` as an
 * entrypoint, so a `timedtext-sniffer.content.test.ts` next to `timedtext-sniffer.content.ts` is a
 * second entrypoint of the same name and `wxt prepare` refuses to run — the whole package stops
 * typechecking and building. It therefore lives beside the other tests of the sniffer's channel
 * (`caption-availability-channel.test.ts`, the isolated side of the same conversation), whose
 * hand-built-`window` harness it follows.
 *
 * WHY IT IS A UNIT TEST AND NOT AN E2E ONE: no test of any kind can dispatch `onInstalled`, and
 * Playwright cannot install or update an extension (`DW-90`). A second evaluation in one page,
 * however, is exactly what the second `executeScript` does, and that part is honest here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const VIDEO_ID = 'abc123'
const ORIGIN = 'https://www.youtube.com'

/** How long the toggle loop is given, in simulated time. Identical for both runs, which is the whole
 *  requirement — the number itself is not a claim about the loop. */
const TOGGLE_WINDOW_MS = 30_000

type Listener = (event: Record<string, unknown>) => void

interface FakePage {
  window: Record<string, unknown>
  /** Every `message` listener the page holds, in registration order. */
  listeners: Listener[]
  /** Arguments of every `player.setOption(...)` call, in order. */
  setOptionCalls: unknown[][]
  pristine: { fetch: unknown; xhrOpen: unknown; xhrSend: unknown }
}

/**
 * The smallest `youtube.com` page the sniffer actually uses: a `#movie_player` with the player's
 * undocumented caption/audio API (the same methods the e2e snapshot mocks), a `window` that can
 * hold `message` listeners and a `fetch`, and an `XMLHttpRequest` with a prototype to patch. The
 * repo has no jsdom, so this follows the hand-built-`window` style of
 * `src/lib/capture/caption-availability-channel.test.ts`.
 *
 * The tracklist it serves never "sticks", so the toggle loop retries — which is useful rather than
 * accidental: a doubled instance shows up as doubled retries, and both runs retry identically.
 */
function installFakePage(): FakePage {
  const listeners: Listener[] = []
  const setOptionCalls: unknown[][] = []

  const player: Record<string, unknown> = {
    loadModule: () => {},
    unloadModule: () => {},
    getOption: (module: string, option: string) =>
      module === 'captions' && option === 'tracklist' ? [{ kind: 'asr', languageCode: 'en' }] : undefined,
    getOptions: () => ['captions'],
    getAudioTrack: () => ({ languageCode: 'en' }),
    setOption: (...args: unknown[]) => {
      setOptionCalls.push(args)
    },
    getPlayerState: () => 1,
    getCurrentTime: () => 12,
    getVideoData: () => ({ video_id: VIDEO_ID }),
    // No ad is showing: the auto-enable holds off entirely while one is (DD-16, Q7).
    classList: { contains: () => false },
    querySelector: () => null,
  }

  const document: Record<string, unknown> = {
    getElementById: (id: string) => (id === 'movie_player' ? player : null),
    querySelector: (selector: string) =>
      selector.includes('movie_player') || selector.includes('html5-video-player') ? player : null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    readyState: 'complete',
    documentElement: {},
    body: {},
  }

  const pristineFetch = async () => ({
    ok: true,
    status: 200,
    clone: () => ({ text: async () => '{}' }),
    text: async () => '{}',
  })

  class FakeXmlHttpRequest {
    open(..._args: unknown[]) {}
    send(..._args: unknown[]) {}
    addEventListener(..._args: unknown[]) {}
  }
  const pristineOpen = FakeXmlHttpRequest.prototype.open
  const pristineSend = FakeXmlHttpRequest.prototype.send

  const location = {
    href: `${ORIGIN}/watch?v=${VIDEO_ID}`,
    search: `?v=${VIDEO_ID}`,
    origin: ORIGIN,
    hostname: 'www.youtube.com',
    pathname: '/watch',
  }

  const win: Record<string, unknown> = {
    fetch: pristineFetch,
    addEventListener: (type: string, fn: Listener) => {
      if (type === 'message') listeners.push(fn)
    },
    removeEventListener: (type: string, fn: Listener) => {
      if (type !== 'message') return
      const at = listeners.indexOf(fn)
      if (at >= 0) listeners.splice(at, 1)
    },
    postMessage: () => {},
    location,
    document,
    ytInitialPlayerResponse: {},
    // Looked up lazily, so the fake timers installed for the test are the ones the page offers.
    requestAnimationFrame: (fn: () => void) => globalThis.setTimeout(fn, 0) as unknown as number,
    setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof globalThis.clearTimeout>) => globalThis.clearTimeout(...args),
  }

  vi.stubGlobal('window', win)
  vi.stubGlobal('self', win)
  vi.stubGlobal('document', document)
  vi.stubGlobal('location', location)
  vi.stubGlobal('XMLHttpRequest', FakeXmlHttpRequest)

  return {
    window: win,
    listeners,
    setOptionCalls,
    pristine: { fetch: pristineFetch, xhrOpen: pristineOpen, xhrSend: pristineSend },
  }
}

const failures: string[] = []

/**
 * One evaluation of the sniffer bundle in the current page — what one `scripting.executeScript` of
 * `content-scripts/timedtext-sniffer.js` does. `resetModules` is what makes the second call a second
 * *evaluation* rather than a second call into the first one's module: a real second injection gets
 * fresh module scope, so a guard held in a module variable would not survive it either.
 *
 * `main()` is started rather than awaited, because under fake timers a routine that sleeps would
 * never settle; the simulated clock below is what lets it run to wherever it gets to.
 */
async function evaluateSniffer(): Promise<void> {
  vi.resetModules()
  vi.stubGlobal('defineContentScript', (definition: unknown) => definition)
  const module = (await import('../../entrypoints/timedtext-sniffer.content')) as unknown as {
    default: { main: () => unknown }
  }
  Promise.resolve(module.default.main()).catch((err: unknown) => {
    failures.push(String((err as Error)?.message ?? err).split('\n')[0])
  })
  await vi.advanceTimersByTimeAsync(0)
}

/** What `App.vue` posts on mount, on the channel the sniffer answers on. */
function requestAutoCaptions(page: FakePage): void {
  const event = {
    data: { source: 'sayagain-content', type: 'request-auto-captions', videoId: VIDEO_ID },
    source: page.window,
    origin: ORIGIN,
  }
  // Every registered listener hears one posted message — which is exactly why two instances answer
  // one request.
  for (const listener of [...page.listeners]) listener(event)
}

interface Observation {
  /** `window.fetch` as it stood after each evaluation. */
  fetchAfter: unknown[]
  /** The XHR prototype methods as they stood after each evaluation. */
  xhrAfter: Array<{ open: unknown; send: unknown }>
  /** How many `message` listeners the page held after each evaluation. */
  listenersAfter: number[]
  /** `setOption('captions','track', {})` — the "off" half of a toggle. */
  offToggles: number
  /** `setOption('captions','track', <a real track>)` — the "on" half. */
  trackSelections: number
  page: FakePage
}

async function observe(evaluations: number): Promise<Observation> {
  const page = installFakePage()
  const fetchAfter: unknown[] = []
  const xhrAfter: Array<{ open: unknown; send: unknown }> = []
  const listenersAfter: number[] = []

  for (let i = 0; i < evaluations; i++) {
    await evaluateSniffer()
    fetchAfter.push(page.window.fetch)
    xhrAfter.push({
      open: (globalThis.XMLHttpRequest as unknown as { prototype: Record<string, unknown> }).prototype.open,
      send: (globalThis.XMLHttpRequest as unknown as { prototype: Record<string, unknown> }).prototype.send,
    })
    listenersAfter.push(page.listeners.length)
  }

  requestAutoCaptions(page)
  await vi.advanceTimersByTimeAsync(TOGGLE_WINDOW_MS)

  const captionTrackCalls = page.setOptionCalls.filter(
    ([module, option]) => module === 'captions' && option === 'track',
  )
  const isRealTrack = (value: unknown) =>
    typeof value === 'object' && value !== null && 'languageCode' in (value as object)

  return {
    fetchAfter,
    xhrAfter,
    listenersAfter,
    offToggles: captionTrackCalls.filter(([, , value]) => !isRealTrack(value)).length,
    trackSelections: captionTrackCalls.filter(([, , value]) => isRealTrack(value)).length,
    page,
  }
}

describe('injecting the sniffer into a page that already has one changes nothing (DD-34)', () => {
  beforeEach(() => {
    failures.length = 0
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('leaves the page’s fetch wrapped exactly once, not a wrapper around a wrapper', async () => {
    // Nested wrappers are the visible half of the harm: N injections give N nested wrappers and N
    // duplicate `timedtext-body` messages per response, with a fresh empty buffer sitting above an
    // older wrapper that holds the body.
    const { fetchAfter, page } = await observe(2)

    expect(fetchAfter[0], 'the first evaluation did not patch `fetch` at all').not.toBe(page.pristine.fetch)
    expect(
      fetchAfter[1],
      'the second evaluation replaced `window.fetch` again — the page now has one wrapper wrapping ' +
        'another, so every caption response is reported twice',
    ).toBe(fetchAfter[0])
  })

  it('patches XMLHttpRequest once — the second evaluation leaves the prototype alone', async () => {
    const { xhrAfter, page } = await observe(2)

    const patchedByFirst = (['open', 'send'] as const).filter(
      (method) =>
        xhrAfter[0]![method] !==
        (method === 'open' ? page.pristine.xhrOpen : page.pristine.xhrSend),
    )
    expect(
      patchedByFirst.length,
      'the first evaluation patched no XMLHttpRequest method, so this check proves nothing — the ' +
        'sniffer is expected to patch the prototype (DD-34)',
    ).toBeGreaterThan(0)

    for (const method of patchedByFirst) {
      expect(
        xhrAfter[1]![method],
        `the second evaluation replaced XMLHttpRequest.prototype.${method} again`,
      ).toBe(xhrAfter[0]![method])
    }
  })

  it('adds no second set of message listeners to the page', async () => {
    // The listeners are the reason the doubling is not merely wasteful: a posted message reaches
    // every listener, so a second set is a second answer to every request the isolated side makes.
    const { listenersAfter } = await observe(2)

    expect(listenersAfter[0], 'the first evaluation registered no message listener').toBeGreaterThan(0)
    expect(
      listenersAfter[1],
      `the page holds ${listenersAfter[1]} message listeners after a second injection where it held ` +
        `${listenersAfter[0]} after the first — the second copy is live and will answer every ` +
        `request twice`,
    ).toBe(listenersAfter[0])
  })

  it('answers one request-auto-captions with ONE caption toggle loop, not two', async () => {
    // The user-visible one. Two loops turn YouTube's captions off and on against one video, which
    // flickers the CC button; the in-flight guard cannot stop it because each instance has its own.
    const once = await observe(1)
    vi.unstubAllGlobals()
    const twice = await observe(2)

    expect(
      once.offToggles,
      'one evaluation produced no caption toggle at all, so this comparison would pass vacuously — ' +
        'the fake page is not driving the auto-enable path',
    ).toBeGreaterThan(0)
    expect(
      twice.offToggles,
      `the page was toggled off ${twice.offToggles} times with two copies of the sniffer in it and ` +
        `${once.offToggles} times with one — a second toggle loop is running, and the user sees ` +
        `YouTube's CC button flicker`,
    ).toBe(once.offToggles)
    expect(
      twice.trackSelections,
      `${twice.trackSelections} track selections with two copies against ${once.trackSelections} ` +
        `with one`,
    ).toBe(once.trackSelections)
  })

  it('nothing in the two evaluations threw', async () => {
    await observe(2)
    expect(failures).toEqual([])
  })

  it('defers to its OWN protocol only — a page left by a sniffer speaking a different one is taken over', async () => {
    // THE HALF THE FIVE CHECKS ABOVE CANNOT SEE. Every one of them is satisfied by a guard that
    // asks only "is a marker here?" and ignores what it says — and a presence-only guard is a
    // different, worse product. DD-34's marker holds a PROTOCOL REVISION on purpose: the window
    // messages between this file and the isolated side are a language, and after an update the
    // deferring instance is the OLD one. If a release ever changes that language, an old sniffer
    // left in charge would answer the new app in words it no longer understands, and the symptom
    // is an empty subtitle strip with nothing in any log, in every tab that happened to be open
    // during the update. That is why a copy finding a DIFFERENT revision must install itself
    // instead of standing down — the deliberate cost being one CC flicker in those tabs, which is
    // visible and transient where the alternative is silent and permanent.
    //
    // The marker is DISCOVERED, not named: neither its property name nor its value is written
    // down here, so this stays a test of the behaviour rather than of the spelling — it goes red
    // on a guard that stopped comparing, and stays green through a rename or a bump.
    const page = installFakePage()
    const beforeAnySniffer = Object.keys(page.window)

    await evaluateSniffer()

    const added = Object.keys(page.window).filter((key) => !beforeAnySniffer.includes(key))
    expect(
      added,
      'one evaluation added no new `window` property, so the guard is not a page-visible marker at ' +
        'all and this test can say nothing about it',
    ).toHaveLength(1)
    const markerKey = added[0]!
    const ownProtocol = page.window[markerKey]
    expect(typeof ownProtocol, 'the marker holds no string revision, so nothing identifies WHICH sniffer is here').toBe(
      'string',
    )
    const patchedByFirst = page.window.fetch

    // The page now looks the way an older release left it: a sniffer is present, and it speaks
    // something else.
    page.window[markerKey] = `${String(ownProtocol)}-SOME-OTHER-PROTOCOL`

    await evaluateSniffer()

    expect(
      page.window.fetch,
      'the second copy deferred to a sniffer speaking a DIFFERENT protocol instead of replacing it — ' +
        'the marker is being read as a yes/no flag, so a future protocol change will be answered by ' +
        'the old sniffer in a language the new app cannot read, and the strip will simply be empty',
    ).not.toBe(patchedByFirst)
    expect(
      page.window[markerKey],
      'the copy that took over did not re-stamp the marker with its own protocol, so a THIRD copy ' +
        'would not know which language this document now speaks',
    ).toBe(ownProtocol)
  })

  it('still instruments a page that has never seen it — the guard belongs to the page, not to the code', async () => {
    // The control that keeps every assertion above honest. If a second evaluation were somehow not
    // running the script at all, they would all pass for the wrong reason. Here the same second
    // evaluation meets a FRESH page and must install itself completely: this is also the ordinary
    // case of a user opening a new YouTube tab after an update.
    const first = await observe(1)
    expect(first.listenersAfter[0]).toBeGreaterThan(0)

    vi.unstubAllGlobals()
    const second = installFakePage()
    await evaluateSniffer()

    expect(
      second.window.fetch,
      'a page with no sniffer in it was left unpatched — the guard is latching on something that ' +
        'outlives the page',
    ).not.toBe(second.pristine.fetch)
    expect(second.listeners.length).toBe(first.listenersAfter[0])
  })
})
