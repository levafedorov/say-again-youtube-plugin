import { test, expect } from './fixtures'
import { openSidebar, storageGetAll } from './helpers'

// Story 1.6 — hover-to-pause setting in the sidebar's settings panel. The
// hover-to-pause *behavior* (video actually pauses) needs a playable video and
// stays out of this suite; here we cover the setting control + its persistence,
// which are pure DOM + local storage.
test.describe('settings panel — hover to pause (1.6)', () => {
  test('opens with hover-to-pause OFF by default', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()
    await expect(page.getByText('Hover to pause')).toBeVisible()
    await expect(page.getByRole('switch')).not.toBeChecked()
  })

  test('toggling hover-to-pause persists and survives reload', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()

    const toggle = page.getByRole('switch')
    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect
      .poll(async () => (await storageGetAll(context)).settings)
      .toMatchObject({ hover_to_pause: true })

    // Restored ON after a reload.
    await page.reload()
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()
    await expect(page.getByRole('switch')).toBeChecked()
  })
})
