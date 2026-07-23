import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSettings, seedCards, makeCard, backendState, storageGetAll } from './helpers'

// Story 8.2 (FR29, AC-76/AC-77, DD-17, T-59) — playing a saved card from the deck
// reopens the capture popup as a prefilled replica of that card, with the STORED
// translation and NO /translate request; cross-video through the one-shot
// local:pendingCardReplay handoff that survives the full page reload.
const FIXTURE = 'youtube-watch-player-cards'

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

  test('the replica survives a hydration remount and appears only AFTER the ad', async ({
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
    await expect(popup(page)).toBeVisible() // opened by the latch on first mount

    // Simulate what YouTube actually does while hydrating: (1) a pre-roll ad starts,
    // and (2) the watch URL churns — our content script rebuilds the whole app on that
    // `wxt:locationchange`. The in-memory latch must survive the remount, and the
    // ad-gate must keep the card hidden until the ad clears.
    await page.evaluate(() => {
      document.getElementById('movie_player')!.classList.add('ad-showing')
      // A history change WXT observes → the content script remounts the Vue app.
      history.replaceState(null, '', location.pathname + location.search + '&pp=hydrate')
    })
    // While the ad is showing, the remounted app must NOT re-open the card.
    await expect(popup(page)).toHaveCount(0)
    // Give the ad-aware poll a moment; it must still hold the card back.
    await page.waitForTimeout(600)
    await expect(popup(page)).toHaveCount(0)

    // Ad ends → the poll re-opens the replica by itself (no user action, no new nav).
    await page.evaluate(() => document.getElementById('movie_player')!.classList.remove('ad-showing'))
    await expect(popup(page)).toBeVisible()
    await expect(popup(page)).toContainText('перевод через перезагрузку')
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
