import { test, expect } from './fixtures'
import { openSidebar, storageGetAll } from './helpers'

// Story 1.6 — hover-to-pause setting in the sidebar's settings panel. The
// hover-to-pause *behavior* (video actually pauses) needs a playable video and
// stays out of this suite; here we cover the setting control + its persistence,
// which are pure DOM + local storage.
test.describe('settings panel — hover to pause (1.6 / 6.2)', () => {
  test('opens with hover-to-pause ON by default (redesign default, 6.2 AC-63)', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()
    await expect(page.getByText('Hover to pause')).toBeVisible()
    // Story 6.2 flipped the fresh-install default from Off to On (the rolling
    // subtitle moves, so pausing on hover is what makes a phrase selectable).
    await expect(page.getByRole('switch')).toBeChecked()
  })

  test('toggling hover-to-pause OFF persists and survives reload', async ({ openWatch, context }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()

    // Starts ON (the 6.2 default); toggling turns it Off and that choice sticks.
    const toggle = page.getByRole('switch')
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect
      .poll(async () => (await storageGetAll(context)).settings)
      .toMatchObject({ hover_to_pause: false })

    // Restored OFF after a reload.
    await page.reload()
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()
    await expect(page.getByRole('switch')).not.toBeChecked()
  })
})
