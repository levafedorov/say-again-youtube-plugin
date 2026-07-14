import { test, expect } from './fixtures'
import { openSidebar, seedCards, makeCard, storageGetAll, readCards } from './helpers'

// Story 1.5 — sidebar phrase list & interactions. Cards are seeded into
// chrome.storage.local so list/order/filter/delete states are deterministic.
test.describe('sidebar — phrase list & interactions (1.5)', () => {
  test('shows saved cards newest-first', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { phrase_text: 'oldest' }),
      makeCard(2, { phrase_text: 'middle' }),
      makeCard(3, { phrase_text: 'newest' }),
    ])
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    const items = page.getByRole('listitem')
    await expect(items).toHaveCount(3)
    await expect(items.nth(0)).toContainText('newest')
    await expect(items.nth(2)).toContainText('oldest')
  })

  test('shows the empty-state message when there are no cards', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect(page.getByText('Select a subtitle phrase to save it here.')).toBeVisible()
  })

  test('deleting a card removes it from the list and storage', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { phrase_text: 'keep me' }),
      makeCard(2, { phrase_text: 'delete me' }),
    ])
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await page
      .getByRole('listitem')
      .filter({ hasText: 'delete me' })
      .getByRole('button', { name: 'Delete phrase' })
      .click()

    await expect(page.getByText('delete me')).toHaveCount(0)
    await expect.poll(async () => (await readCards(context)).length).toBe(1)
  })

  test('current-video-only filter shows only this video’s cards and persists', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { video_id: 'SMOKE_TEST', phrase_text: 'this video A' }),
      makeCard(2, { video_id: 'SMOKE_TEST', phrase_text: 'this video B' }),
      makeCard(3, { video_id: 'OTHER_VID', phrase_text: 'other video' }),
    ])
    const page = await openWatch('youtube-watch-player') // v=SMOKE_TEST
    await openSidebar(page)

    await expect(page.getByRole('listitem')).toHaveCount(3)
    await page.getByRole('checkbox', { name: 'Current video only' }).check()
    await expect(page.getByRole('listitem')).toHaveCount(2)
    await expect(page.getByText('other video')).toHaveCount(0)
    await expect
      .poll(async () => (await storageGetAll(context)).ui)
      .toMatchObject({ current_video_only: true })
  })

  test('sidebar open state is restored after a reload', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect.poll(async () => (await storageGetAll(context)).ui).toMatchObject({ sidebar_open: true })

    await page.reload()
    // Restored open with no click → the open-state body (empty message) shows.
    await expect(page.getByText('Select a subtitle phrase to save it here.')).toBeVisible()
  })

  test('Play on a card from another video navigates to that video', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, {
        video_id: 'OTHER_VID',
        video_url: 'https://www.youtube.com/watch?v=OTHER_VID',
        phrase_text: 'far away',
        timestamp_seconds: 42,
      }),
    ])
    const page = await openWatch('youtube-watch-player') // v=SMOKE_TEST
    await openSidebar(page)

    await page.getByRole('button', { name: '▶ Play' }).click()
    await page.waitForURL(/[?&]v=OTHER_VID/)
    expect(page.url()).toContain('v=OTHER_VID')
  })

  test('dangerous characters in a card render as literal text', async ({ openWatch, context }) => {
    await seedCards(context, [makeCard(1, { phrase_text: 'x <b> & "y"' })])
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect(page.getByRole('listitem').getByText('x <b> & "y"')).toBeVisible()
  })
})
