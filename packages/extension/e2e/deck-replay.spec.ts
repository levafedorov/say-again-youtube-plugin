import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import {
  seedSettings,
  seedCards,
  makeCard,
  backendState,
  storageGetAll,
  WATCHDOG_ELAPSED_MS,
} from './helpers'

// Story 8.2 (FR29, AC-76/AC-77, DD-17, T-59) — playing a saved card from the deck
// reopens the capture popup as a prefilled replica of that card, with the STORED
// translation and NO /translate request; cross-video through the one-shot
// local:pendingCardReplay handoff that survives the full page reload.
const FIXTURE = 'youtube-watch-player-cards'

// Per-word ASR transcript, same shape as strip.spec.ts: line "alpha bravo charlie
// delta" (cue 0 → 2.0). A saved sub-phrase "alpha bravo" ends at 0.6s (where "charlie"
// begins) — well before the line end (2.0s), so a replay that stops at 0.6 proves the
// PHRASE was replayed, not the whole line.
const ASR_BODY = {
  events: [
    {
      tStartMs: 0,
      segs: [
        { utf8: 'alpha', tOffsetMs: 0 },
        { utf8: 'bravo', tOffsetMs: 300 },
        { utf8: 'charlie', tOffsetMs: 600 },
        { utf8: 'delta', tOffsetMs: 900 },
        { utf8: 'echo', tOffsetMs: 2000 },
        { utf8: 'foxtrot', tOffsetMs: 2300 },
      ],
    },
  ],
}

async function postStripTranscript(page: Page, body: unknown, videoId: string) {
  await page.evaluate(
    ({ body, videoId }) => {
      window.postMessage(
        { source: 'sayagain-sniffer', type: 'timedtext-body', videoId, body: JSON.stringify(body) },
        '*',
      )
    },
    { body, videoId },
  )
}

async function setClock(page: Page, seconds: number) {
  await page.evaluate((s) => {
    ;(document.querySelector('video') as HTMLVideoElement).currentTime = s
  }, seconds)
}

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

const popup = (page: Page) => page.getByRole('dialog', { name: 'Saved phrase' })

test.describe('deck replay opens the card replica (8.2)', () => {
  test('same video: the popup opens prefilled + saved, with NO translate request (AC-76)', async ({
    openWatch,
    context,
    request,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'seeded deck phrase',
        translation: 'сохранённый перевод',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE) // ?v=SMOKE_TEST — the card's own video
    await openPanel(page)
    await page.getByText('seeded deck phrase').click()

    // The replica: phrase + STORED translation + the green "Saved" state.
    await expect(popup(page)).toBeVisible()
    await expect(popup(page)).toContainText('seeded deck phrase')
    await expect(popup(page)).toContainText('сохранённый перевод')
    await expect(popup(page).getByRole('button', { name: 'Saved' })).toBeVisible()

    // The whole point: the stored translation is shown without a translate call.
    expect((await backendState(request)).counts.translate).toBe(0)
  })

  test('same video: a replica whose stored language differs still shows it as-is (T-59)', async ({
    openWatch,
    context,
    request,
  }) => {
    // Current native language is French; the card was translated to Russian.
    await seedSettings(context, { hover_to_pause: false, native_language: 'fr' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'seeded deck phrase',
        translation: 'сохранённый перевод',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await page.getByText('seeded deck phrase').click()

    await expect(popup(page)).toContainText('сохранённый перевод')
    expect((await backendState(request)).counts.translate).toBe(0)
  })

  test('cross video: full reload lands on the card moment and auto-opens the replica; the handoff is one-shot (AC-77)', async ({
    openWatch,
    context,
    request,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'cross video phrase',
        video_id: 'OTHER_VID',
        // The &fixture= param rides through navigateTo untouched, so the destination
        // full-reload is served from the local snapshot too.
        video_url: `https://www.youtube.com/watch?v=OTHER_VID&fixture=${FIXTURE}`,
        timestamp_seconds: 30,
        translation: 'перевод через перезагрузку',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE) // ?v=SMOKE_TEST — a DIFFERENT video
    await openPanel(page)
    await page.getByText('cross video phrase').click()

    // Full page reload onto the card's video at its moment (?t= from navigateTo).
    await page.waitForURL(/v=OTHER_VID/)
    expect(new URL(page.url()).searchParams.get('t')).toBe('30')

    // After load the replica opens by itself, prefilled, saved, no translate call.
    await expect(popup(page)).toBeVisible()
    await expect(popup(page)).toContainText('cross video phrase')
    await expect(popup(page)).toContainText('перевод через перезагрузку')
    await expect(popup(page).getByRole('button', { name: 'Saved' })).toBeVisible()
    expect((await backendState(request)).counts.translate).toBe(0)

    // One-shot: the handoff record is consumed…
    expect((await storageGetAll(context)).pendingCardReplay ?? null).toBeNull()
    // …so a plain reload of the same video does NOT reopen the card.
    await page.reload()
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await expect(popup(page)).toHaveCount(0)
  })

  test('a same-video hydration churn does NOT rebuild the app — the open deck replica stays put (no flicker, Story 10.3)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'cross video phrase',
        video_id: 'OTHER_VID',
        video_url: `https://www.youtube.com/watch?v=OTHER_VID&fixture=${FIXTURE}`,
        timestamp_seconds: 30,
        translation: 'перевод через перезагрузку',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE) // a DIFFERENT video
    await openPanel(page)
    await page.getByText('cross video phrase').click()
    await page.waitForURL(/v=OTHER_VID/)
    await expect(popup(page)).toBeVisible() // opened on the first mount

    // The shadow host as it stands now — a full app rebuild would REPLACE this element.
    const hostBefore = await page.locator('say-again-ui').elementHandle()

    // What YouTube actually does while hydrating a watch page: it churns the URL on the
    // SAME video (adds a tracking param) — announcing nothing, so only the URL watchdog
    // ever sees it (DD-22); and a mid-roll ad may start. Before Story 10.3 each churn rebuilt the whole app — tearing
    // the replica down and reopening it (the visible out/in/out flicker). Now a same-video
    // churn is a no-op for the mount, so nothing is torn down.
    await page.evaluate(() => {
      document.getElementById('movie_player')!.classList.add('ad-showing')
      history.replaceState(null, '', location.pathname + location.search + '&pp=hydrate')
    })

    // The replica stays visible the whole time (no flicker), the count never drops to 0,
    // and the shadow host is the very SAME element — proof the app was not rebuilt.
    //
    // The wait must outlast the URL watchdog (1 s poll + 2 s grace, DD-22), or this
    // asserts "nothing rebuilt" before anything could possibly have noticed the churn —
    // it was 600 ms until Story 11.2, i.e. shorter than the poll alone.
    await expect(popup(page)).toBeVisible()
    await page.waitForTimeout(WATCHDOG_ELAPSED_MS)
    await expect(popup(page)).toHaveCount(1)
    const sameHost = await page.evaluate(
      (before) => before === document.querySelector('say-again-ui'),
      hostBefore,
    )
    expect(sameHost).toBe(true)

    // The already-open popup is not torn away by the mid-roll ad (Story 10.2, AC-87) and
    // still shows the stored translation.
    await page.evaluate(() => document.getElementById('movie_player')!.classList.remove('ad-showing'))
    await expect(popup(page)).toContainText('перевод через перезагрузку')
  })

  test('cross video: the auto-replay covers the saved PHRASE and pauses, not the whole line', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'alpha bravo', // a SUB-phrase of the line "alpha bravo charlie delta"
        video_id: 'OTHER_VID',
        video_url: `https://www.youtube.com/watch?v=OTHER_VID&fixture=${FIXTURE}`,
        timestamp_seconds: 0,
        translation: 'перевод',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE) // a DIFFERENT video
    await openPanel(page)
    await page.getByText('alpha bravo', { exact: true }).click()
    await page.waitForURL(/v=OTHER_VID/)
    await expect(popup(page)).toBeVisible()

    const paused = () => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).paused)

    // The destination transcript arrives AFTER the video is ready. The replay must WAIT
    // for it, then seek to 0 and play the PHRASE — so it starts playing only now.
    await postStripTranscript(page, ASR_BODY, 'OTHER_VID')
    await expect.poll(paused, { timeout: 12_000 }).toBe(false)

    // Advance past the PHRASE end (0.6s) but well before the LINE end (2.0s). The replay
    // must have paused at the phrase end — if it had replayed the whole line it would
    // still be playing here.
    await setClock(page, 0.7)
    await expect.poll(paused).toBe(true)
    // And it did not run on to the line end.
    const t = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).currentTime)
    expect(t).toBeLessThan(2.0)
  })

  test('a card with a pending translation falls back to the normal translate flow', async ({
    openWatch,
    context,
    request,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'ru' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'seeded deck phrase',
        translation: null,
        translation_status: 'pending',
        translation_lang: 'ru',
      }),
    ])

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    // exact: the background retry may have already filled the row's translation with
    // the echoed "[ru] seeded deck phrase …", which substring-matches the phrase.
    await page.getByText('seeded deck phrase', { exact: true }).click()

    // No STORED translation at seed time → the popup must end up showing a LIVE
    // pipeline result (the fake backend echoes `[lang] text`), never a blank line.
    // Whether the popup's own translate or the background pending-retry won the race,
    // the API was genuinely called — the no-call rule is only for stored translations.
    await expect(popup(page)).toBeVisible()
    await expect(popup(page)).toContainText('[ru] seeded deck phrase')
    expect((await backendState(request)).counts.translate).toBeGreaterThanOrEqual(1)
  })
})

// B1 (batch/replay-parity-and-races, AC-B1.1…AC-B1.5) — the DASHBOARD deck, the one
// on no-video pages (home / search / channel), must end in exactly the same place as
// the watch-page deck above: the card's video, the card reopened prefilled, the phrase
// played once and then paused. The dashboard path is always a real page load (AC-90,
// FR34 — only a genuine load makes YouTube honour `?t=`), so the intent has to travel
// through the same one-shot `local:pendingCardReplay` handoff the cross-video watch
// case uses. These cases are the home-feed twins of the two cross-video cases above;
// where they diverge from them, the dashboard deck is the one that is wrong.
const dashboardTab = (page: Page) => page.getByRole('button', { name: 'Open cards' })

test.describe('dashboard deck replay — same arrival as the watch-page deck (B1)', () => {
  test('from the home feed: pressing Play on a deck card loads that video with the card reopened, prefilled and saved, and no translate request (AC-B1.1, AC-B1.3)', async ({
    openHome,
    context,
    request,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'dashboard deck phrase',
        video_id: 'OTHER_VID',
        // The &fixture= param rides through navigateTo untouched, so the destination
        // page load is served from the local player snapshot too.
        video_url: `https://www.youtube.com/watch?v=OTHER_VID&fixture=${FIXTURE}`,
        timestamp_seconds: 30,
        translation: 'перевод из панели',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    // A no-video page: the home feed, where only the dashboard surface mounts.
    const page = await openHome()
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await dashboardTab(page).click()
    await page.getByText('dashboard deck phrase').click()

    // Lands on the card's video at the card's moment.
    await page.waitForURL(/v=OTHER_VID/)
    expect(new URL(page.url()).searchParams.get('t')).toBe('30')

    // …and the card comes back by itself: phrase, STORED translation, green Saved —
    // the same replica the watch-page deck produces (AC-77 / FR29).
    await expect(popup(page)).toBeVisible()
    await expect(popup(page)).toContainText('dashboard deck phrase')
    await expect(popup(page)).toContainText('перевод из панели')
    await expect(popup(page).getByRole('button', { name: 'Saved' })).toBeVisible()

    // The stored translation is shown without asking the backend for it again (T-59).
    expect((await backendState(request)).counts.translate).toBe(0)
  })

  test('from the home feed: the card that reopened does not come back on the next plain reload (AC-B1.4)', async ({
    openHome,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'dashboard deck phrase',
        video_id: 'OTHER_VID',
        video_url: `https://www.youtube.com/watch?v=OTHER_VID&fixture=${FIXTURE}`,
        timestamp_seconds: 30,
        translation: 'перевод из панели',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openHome()
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await dashboardTab(page).click()
    await page.getByText('dashboard deck phrase').click()
    await page.waitForURL(/v=OTHER_VID/)
    await expect(popup(page)).toBeVisible()

    // One-shot: the handoff record is consumed by the arrival it was written for…
    expect((await storageGetAll(context)).pendingCardReplay ?? null).toBeNull()
    // …so watching this video again later does not spontaneously pop the card open.
    await page.reload()
    await page.locator('say-again-ui').waitFor({ state: 'attached' })

    // The popup has to be given a REAL chance to appear before we assert it does not.
    // A count-of-zero read straight after mount is satisfied by "not built yet" — it
    // would stay green even if the record survived consumption entirely, because on an
    // honest arrival the card opens only once the page has finished loading (the replay
    // arms itself behind `readyState === 'complete'` and the end of any ad), which is
    // strictly later than the mount just waited for. So: wait for the load, then sit out
    // the same window the neighbouring flicker test uses to prove a non-event, and only
    // then assert the absence.
    await page.waitForLoadState('load')
    await page.waitForTimeout(WATCHDOG_ELAPSED_MS)
    await expect(popup(page)).toHaveCount(0)
  })

  test('from the home feed: the arrival plays the saved PHRASE once and pauses at its end, not on into the next line (AC-B1.2)', async ({
    openHome,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedCards(context, [
      makeCard(1, {
        phrase_text: 'alpha bravo', // a SUB-phrase of the line "alpha bravo charlie delta"
        video_id: 'OTHER_VID',
        video_url: `https://www.youtube.com/watch?v=OTHER_VID&fixture=${FIXTURE}`,
        timestamp_seconds: 0,
        translation: 'перевод',
        translation_status: 'done',
        translation_lang: 'ru',
      }),
    ])

    const page = await openHome()
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await dashboardTab(page).click()
    await page.getByText('alpha bravo', { exact: true }).click()
    await page.waitForURL(/v=OTHER_VID/)
    await expect(popup(page)).toBeVisible()

    const paused = () => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).paused)

    // The destination transcript arrives AFTER the video is ready. The replay must WAIT
    // for it, then seek to 0 and play the PHRASE — so playback starts only now.
    await postStripTranscript(page, ASR_BODY, 'OTHER_VID')
    await expect.poll(paused, { timeout: 12_000 }).toBe(false)

    // Advance past the PHRASE end (0.6s) but well before the LINE end (2.0s). A replay
    // that stopped at the phrase is paused here; one that ran on is still playing.
    await setClock(page, 0.7)
    await expect.poll(paused).toBe(true)

    // And the same "phrase, not line" rule as the person sees it on screen: the card
    // that came back carries the SAVED sub-phrase, not the whole caption line it was cut
    // from. (Reading the clock back here would prove nothing — 0.7 is the value this
    // test itself just assigned, so the check could never fail.)
    await expect(popup(page)).toContainText('alpha bravo')
    await expect(popup(page)).not.toContainText('charlie')
  })
})
