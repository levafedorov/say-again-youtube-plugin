import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { YouTubePlayerAdapter } from './youtube-player-adapter'
import { cancelCurrentLanding } from '../navigation/land-on-moment'
import { LAND_POLL_MS, LAND_TIMEOUT_MS } from '../tuning'

// The landing watcher armed by a cross-video deck jump (DD-23) outlives the Vue app on
// purpose: it has to sit out a pre-roll ad, so it polls for up to five minutes. Because
// it outlives the app, "there is an unfinished landing" is a fact about the DOCUMENT,
// and every test here arms it through ONE object and retires it through ANOTHER.
//
// That distinction is not academic — it is the defect this file exists to prevent from
// coming back. A document holds THREE adapter instances: the content entrypoint's
// (`entrypoints/content/index.ts`, used for the readiness signal and the CSS, and never
// for navigation), `App.vue`'s (which is the one that actually jumps, and which is
// rebuilt on every video-to-video navigation), and `DashboardApp.vue`'s. A cancel that
// lives on the instance can only ever retire a landing that same instance armed, so the
// switch-off path — which runs in the entrypoint, holding the instance that never
// navigates — cancelled nothing at all while every test still passed, because the
// earlier tests armed and cancelled on one and the same object.
//
// Deliberately NOT mocked: `land-on-moment` runs for real here, over fake timers, so
// these assert that the watcher's timers are actually gone rather than that a stub was
// called. `youtube-player-adapter.test.ts` stubs the module and pins the delegation.
//
// `environment: 'node'` — no DOM, so the watch page is stubbed by hand. The router stub
// mirrors the one behaviour the adapter depends on: `yt-navigate` is handled
// SYNCHRONOUSLY, so the URL already names the destination when dispatchEvent returns.
const PREVIOUS_MEDIA = 'blob:the-video-we-left'
const DESTINATION_MEDIA = 'blob:the-video-we-asked-for'
const SAVED_MOMENT = 120

function fakeWatchPage(startId: string) {
  const page = { videoId: startId, adShowing: false }
  // `ad-showing` is how the adapter sees an ad; the pre-roll case is what makes a
  // landing sit around long enough for a user to switch SayAgain off mid-flight.
  const player = { classList: { contains: (cls: string) => page.adShowing && cls.startsWith('ad') } }
  const app = {
    dispatchEvent: (e: CustomEvent) => {
      page.videoId = e.detail.endpoint.watchEndpoint.videoId
      return true
    },
  }
  const video = {
    // Still the media we are leaving: the router flips the URL before the player swaps
    // the media, and the landing refuses to seek until it sees a different source.
    currentSrc: PREVIOUS_MEDIA,
    readyState: 1,
    duration: 600,
    currentTime: 0,
    paused: false,
    play: () => Promise.resolve(),
    pause: () => {
      video.paused = true
    },
  }
  vi.stubGlobal('location', {
    get href() {
      return `https://www.youtube.com/watch?v=${page.videoId}`
    },
  })
  vi.stubGlobal('document', {
    querySelector: (sel: string) => {
      if (sel === '#movie_player' || sel === '.html5-video-player') return player
      if (sel === 'ytd-app') return app
      if (sel === 'video') return video
      return null
    },
  })
  return Object.assign(page, { video })
}

describe('a pending landing belongs to the document, not to the adapter that armed it', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    // The landing is document-scoped, so it is module state: retire it between tests.
    cancelCurrentLanding()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('the toolbar switch retires a landing armed by a DIFFERENT object', () => {
    // What the user does: opens a card saved from another video, so the deck jumps and a
    // pre-roll ad starts; while the ad is running they click the toolbar icon and switch
    // SayAgain off. What must NOT happen: the ad ends and the video seeks itself to the
    // saved moment and pauses, minutes later, with no SayAgain UI on screen to explain
    // why the player moved on its own.
    const page = fakeWatchPage('AAA')

    // The jump is made by App.vue's adapter — the only instance that ever navigates.
    const appAdapter = new YouTubePlayerAdapter()
    appAdapter.navigateTo('https://www.youtube.com/watch?v=BBB', SAVED_MOMENT)
    page.adShowing = true
    vi.advanceTimersByTime(LAND_POLL_MS * 4)
    expect(vi.getTimerCount()).toBeGreaterThan(0) // still armed, waiting the ad out

    // The switch goes off. The gate lives in the content entrypoint, which holds a
    // DIFFERENT adapter instance — the one used for the readiness signal and the CSS,
    // which has never navigated anywhere and therefore has no handle on this landing.
    // Whatever the gate calls must retire the landing all the same.
    cancelCurrentLanding()

    // The ad ends and the destination's media finally arrives — the exact moment the
    // watcher was waiting for.
    page.adShowing = false
    page.video.currentSrc = DESTINATION_MEDIA
    vi.advanceTimersByTime(LAND_TIMEOUT_MS)

    expect(page.video.currentTime).toBe(0) // the playhead never moved
    expect(page.video.paused).toBe(false) // and nothing paused the video
    expect(vi.getTimerCount()).toBe(0) // no poll left running
  })

  it('without the switch, the same landing still does its job', () => {
    // The guard on the test above: it must fail because the landing was RETIRED, not
    // because this fake page can never land at all.
    const page = fakeWatchPage('AAA')

    const appAdapter = new YouTubePlayerAdapter()
    appAdapter.navigateTo('https://www.youtube.com/watch?v=BBB', SAVED_MOMENT)
    page.adShowing = true
    vi.advanceTimersByTime(LAND_POLL_MS * 4)

    page.adShowing = false
    page.video.currentSrc = DESTINATION_MEDIA
    vi.advanceTimersByTime(LAND_POLL_MS)

    expect(page.video.currentTime).toBe(SAVED_MOMENT)
    expect(page.video.paused).toBe(true) // held for the card to replay
  })
})
