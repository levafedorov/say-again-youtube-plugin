import { test, expect } from './fixtures'
import { openSidebar, readCards, selectCaption, seedSettings } from './helpers'

const CAPTION = 'Hello there general Kenobi'

// A native language is already chosen, so the first-run prompt (whose backdrop
// would block the Save click) never opens — these tests are about saving, not
// first-run onboarding.
test.beforeEach(async ({ context }) => {
  await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
})

// Wait until the persisted card count reaches `n` — the deterministic success
// signal (the on-screen "Saved!" notice self-clears after ~2s, so it's read
// separately, not used as the gate here).
async function expectCardCount(context: Parameters<typeof readCards>[0], n: number) {
  await expect.poll(async () => (await readCards(context)).length, { timeout: 5000 }).toBe(n)
}

// Story 1.4 — save a captured phrase to local storage, automated end-to-end:
// real drag-select → Save → assert the persisted chrome.storage.local record
// (read via the service worker, in place of the manual DevTools inspection).
test.describe('save a phrase to local storage (1.4)', () => {
  test('Save writes a full card record', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()

    await expectCardCount(context, 1)
    const [card] = await readCards(context)
    expect(card).toMatchObject({
      phrase_text: CAPTION,
      platform: 'youtube',
      video_id: 'SMOKE_TEST',
      video_title: 'Capture Test Video',
      video_url: 'https://www.youtube.com/watch?v=SMOKE_TEST',
    })
    expect(typeof card.id).toBe('string')
    expect(card.created_at).toBeTruthy()
  })

  // KI-1 FIXED in Story 6.1 (was test.fixme). The confirmation is now the PlayerBanner
  // 'saved' notice, driven by a `bannerSaved` flag set AFTER the write and kept OUT of
  // the clearSelection→clearSaveFeedback reset path — so it survives the reactive flush
  // and actually paints (the old body-level "Saved." reset itself in the same flush).
  test('Save shows a brief on-screen confirmation', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Saved!')).toBeVisible({ timeout: 3000 })
  })

  test('a saved card survives a page reload', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-player')
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expectCardCount(context, 1)

    await page.reload()
    await openSidebar(page)
    // Scope to the sidebar card's phrase line; `exact` avoids also matching the
    // translation line ("[en] <phrase>") the fake backend fills in.
    await expect(page.getByRole('listitem').getByText(CAPTION, { exact: true })).toBeVisible()
    await expectCardCount(context, 1)
  })

  test('a card saved on another video records that video id', async ({ openWatch, context }) => {
    const p1 = await openWatch('youtube-watch-player')
    await selectCaption(p1)
    await p1.getByRole('button', { name: 'Save' }).click()
    await expectCardCount(context, 1)
    await p1.close()

    const p2 = await openWatch('youtube-watch-player', 'VIDEO_TWO')
    await selectCaption(p2)
    await p2.getByRole('button', { name: 'Save' }).click()
    await expectCardCount(context, 2)

    const ids = (await readCards(context)).map((c) => c.video_id).sort()
    expect(ids).toEqual(['SMOKE_TEST', 'VIDEO_TWO'])
  })

  test('dangerous characters are stored verbatim and rendered as text', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-xss')
    await selectCaption(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expectCardCount(context, 1)

    const [card] = await readCards(context)
    expect(card.phrase_text).toBe('tag <b> amp & quote "x"')

    // Sidebar must render it as literal text (Vue escapes) — no injected <b>.
    // `exact` matches the phrase line, not the "[en] …" translation line.
    await openSidebar(page)
    await expect(page.getByRole('listitem').getByText('tag <b> amp & quote "x"', { exact: true })).toBeVisible()
  })
})

// NOTE — bug this harness surfaced (Story 1.4 "Saved." confirmation), NOW FIXED in
// Story 6.1. The old body-level "Saved." banner used a `saved` ref that onSave() set and
// then clearSelection() → the selectedPhrase watcher → clearSaveFeedback() reset to false
// in the SAME reactive flush, so it never painted. Story 6.1 replaced it with the
// PlayerBanner 'saved' notice driven by a `bannerSaved` flag that lives outside that reset
// path; the test above (un-fixme'd) is the standing regression check.
