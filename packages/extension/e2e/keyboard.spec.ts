import { test, expect } from './fixtures'
import { openSidebar } from './helpers'

// Story 2.5 — keyboard-event isolation. Keystrokes typed inside a SayAgain input
// (the language picker) must be stopped before they reach the page's document,
// so YouTube shortcuts don't fire; keystrokes typed elsewhere must NOT be
// stopped. We install a document-level keydown listener on the page and check
// whether keys reach it.
const installKeyProbe = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __keys: string[] }).__keys = []
    document.addEventListener('keydown', (e) =>
      (window as unknown as { __keys: string[] }).__keys.push(e.key),
    )
  })
const probedKeys = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __keys: string[] }).__keys)

test.describe('keyboard isolation for picker inputs (2.5)', () => {
  test('typing in the language picker does not leak keys to the page', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()
    await page.getByRole('combobox').click() // focus the picker <input>

    await installKeyProbe(page)
    await page.keyboard.press('k')
    await page.keyboard.press('f')

    // Isolated at the .overlay guard → nothing reached the page document.
    expect(await probedKeys(page)).toEqual([])
  })

  test('keys typed outside a SayAgain input do reach the page', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page) // ensures the app has mounted

    await installKeyProbe(page)
    await page.locator('#movie_player').click() // focus a non-editable page element
    await page.keyboard.press('k')

    expect(await probedKeys(page)).toContain('k')
  })
})
