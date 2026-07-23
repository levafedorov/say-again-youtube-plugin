import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSettings } from './helpers'

// Auto-enable captions must pick the ASR (auto-generated) subtitle track whose LANGUAGE
// matches the CURRENTLY PLAYING audio track. A multi-audio video (original + dubs) exposes
// several ASR tracks; picking the first one would run the karaoke strip in a language the
// user isn't hearing. These tests drive the REAL main-world sniffer
// (timedtext-sniffer.content.ts) against a scriptable mock of the player's caption/audio
// JS API (pages/youtube-watch-player-multiaudio.html): the mock reads its scenario from
// `window.__SA_E2E` and records the selected track's language into `window.__saSelectedTrack`.
const FIXTURE = 'youtube-watch-player-multiaudio'

// A minimal ASR caption track as YouTube's tracklist returns them (kind:'asr' + languageCode).
function asr(languageCode: string) {
  return { kind: 'asr', languageCode }
}

interface Scenario {
  tracks: Array<{ kind: string; languageCode: string }>
  audio?: Record<string, unknown> | null
  initialResponse?: Record<string, unknown>
}

async function waitForApp(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

// Set the scenario the mock player serves, then trigger auto-enable the way App.vue does
// on mount (`request-auto-captions`). getOption/getAudioTrack read `__SA_E2E` lazily, so
// setting it before the message is what makes selection deterministic.
async function runAutoEnable(page: Page, scenario: Scenario, videoId: string) {
  await page.evaluate(
    ({ scenario, videoId }) => {
      const w = window as unknown as {
        __SA_E2E?: unknown
        __saSelectedTrack?: unknown
        ytInitialPlayerResponse?: unknown
      }
      w.__SA_E2E = { tracks: scenario.tracks, audio: scenario.audio ?? undefined }
      if (scenario.initialResponse) w.ytInitialPlayerResponse = scenario.initialResponse
      delete w.__saSelectedTrack
      window.postMessage(
        { source: 'sayagain-content', type: 'request-auto-captions', videoId },
        '*',
      )
    },
    { scenario, videoId },
  )
}

// The languageCode of the track the sniffer selected via setOption('captions','track', …).
function selectedLang(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () => (window as unknown as { __saSelectedTrack?: { languageCode?: string } }).__saSelectedTrack?.languageCode,
  )
}

test.describe('auto-enable captions: pick the ASR track matching the audio', () => {
  test('multi-audio: exact language match — Spanish audio → Spanish ASR, not the first (English) ASR', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'MULTI_ES')
    await waitForApp(page)

    // Audio track is Spanish; tracklist is [en, es]. The old code picked en (first ASR).
    await runAutoEnable(page, { tracks: [asr('en'), asr('es')], audio: { languageCode: 'es' } }, 'MULTI_ES')

    await expect.poll(() => selectedLang(page), { timeout: 10_000 }).toBe('es')
  })

  test('multi-audio: base-language match — en-US audio matches the plain "en" ASR', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'MULTI_ENUS')
    await waitForApp(page)

    // Audio en-US has no exact tracklist entry; it must fall to the base-language "en".
    await runAutoEnable(page, { tracks: [asr('en'), asr('es')], audio: { languageCode: 'en-US' } }, 'MULTI_ENUS')

    await expect.poll(() => selectedLang(page), { timeout: 10_000 }).toBe('en')
  })

  test('multi-audio: no match — an unavailable audio language falls back to the first ASR', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'MULTI_FR')
    await waitForApp(page)

    // Audio fr has no ASR track; the safe fallback is the first ASR (en), never empty.
    await runAutoEnable(page, { tracks: [asr('en'), asr('es')], audio: { languageCode: 'fr' } }, 'MULTI_FR')

    await expect.poll(() => selectedLang(page), { timeout: 10_000 }).toBe('en')
  })

  test('multi-audio: language read from the xtags-style id when there is no clean field', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'MULTI_XTAGS')
    await waitForApp(page)

    // No languageCode field — only an opaque id carrying `lang=es`. The defensive parse
    // must still recover "es".
    await runAutoEnable(page, { tracks: [asr('en'), asr('es')], audio: { id: '251;lang=es;xtags=…' } }, 'MULTI_XTAGS')

    await expect.poll(() => selectedLang(page), { timeout: 10_000 }).toBe('es')
  })

  test('multi-audio: source-B fallback — no getAudioTrack, language taken from ytInitialPlayerResponse', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'MULTI_SRCB')
    await waitForApp(page)

    // getAudioTrack() yields nothing usable; the default audio track (index 1) maps to the
    // Spanish caption track via ytInitialPlayerResponse.
    await runAutoEnable(
      page,
      {
        tracks: [asr('en'), asr('es')],
        audio: null,
        initialResponse: {
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [{ languageCode: 'en' }, { languageCode: 'es' }],
              audioTracks: [{ captionTrackIndices: [0] }, { captionTrackIndices: [1] }],
              defaultAudioTrackIndex: 1,
            },
          },
        },
      },
      'MULTI_SRCB',
    )

    await expect.poll(() => selectedLang(page), { timeout: 10_000 }).toBe('es')
  })

  test('single-audio regression: one ASR track is selected unchanged, no audio API needed', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'SINGLE_EN')
    await waitForApp(page)

    // One ASR track, and the mock has no getAudioTrack data — the previous behavior
    // (pick the sole ASR) must hold, proving single-audio videos are untouched.
    await runAutoEnable(page, { tracks: [asr('en')], audio: null }, 'SINGLE_EN')

    await expect.poll(() => selectedLang(page), { timeout: 10_000 }).toBe('en')
  })
})
