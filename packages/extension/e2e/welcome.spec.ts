import { test, expect } from './fixtures'
import { storageGetAll } from './helpers'

// EXP-02 — the welcome page that opens in its own tab on install.
//
// WHAT IS NOT HERE, and cannot be: the OPENING itself. Playwright cannot install or
// update an extension and `runtime.onInstalled` cannot be dispatched from a test
// (DW-90 — the same limit the activation work ran into), so "a fresh install opens this
// tab" stays a manual check. Everything the tab is FOR is covered below: that it renders
// without the extension APIs a content script has, that choosing a language writes the
// same setting the rest of the app reads, and that the choice survives a reload.
test.describe('the welcome page (EXP-02)', () => {
  const open = async (page: import('@playwright/test').Page, extensionId: string) => {
    await page.goto(`chrome-extension://${extensionId}/welcome.html`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  }

  test('greets a new user with the two things they need: the language and what it does', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await expect(page.getByRole('heading', { name: 'Which language should we translate into?' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible()
    // The four steps are the page's whole explanation — if one silently stops rendering
    // the page still "works" and teaches less.
    await expect(page.getByText('Open a video with subtitles')).toBeVisible()
    await expect(page.getByText('Click a line to hear it again')).toBeVisible()
    await expect(page.getByText('Select a phrase to keep it')).toBeVisible()
    await expect(page.getByText('Review what you saved')).toBeVisible()
  })

  test('the headline feature is on the page, with what the microphone is for', async ({
    context,
    extensionId,
  }) => {
    // EXP-01. A new user who reads nothing else should still leave knowing they can talk
    // back to the video — and should meet the microphone prompt having been told why.
    const page = await context.newPage()
    await open(page, extensionId)

    await expect(
      page.getByRole('heading', { name: 'Say it back, and hear how close you were' }),
    ).toBeVisible()
    await expect(page.getByText('Hear the line once more')).toBeVisible()
    await expect(page.getByText('Press the microphone and repeat it')).toBeVisible()
    await expect(page.getByText('See what landed')).toBeVisible()
    // The prompt says youtube.com, which reads as a bug unless it was explained first.
    await expect(page.getByText(/will ask for the microphone/)).toBeVisible()
  })

  test('nothing is chosen for the user in advance', async ({ context, extensionId }) => {
    const page = await context.newPage()
    await open(page, extensionId)
    await expect(page.getByText('Pick one to carry on.')).toBeVisible()
  })

  test('choosing a language saves it as the setting the rest of the app reads', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await page.getByRole('button', { name: /Español/ }).click()

    // What the user sees…
    await expect(page.getByText('Saved — phrases will be translated into Spanish.')).toBeVisible()
    // …and what actually landed on disk, under the key every other surface reads.
    await expect
      .poll(async () => {
        const all = await storageGetAll(context)
        // Raw storage key — WXT's `local:settings` item is stored as `settings`.
        return (all.settings as { native_language?: string } | undefined)?.native_language
      })
      .toBe('es')
  })

  test('the choice is still there when the page is opened again', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)
    await page.getByRole('button', { name: /Français/ }).click()
    await expect(page.getByText('Saved — phrases will be translated into French.')).toBeVisible()

    await page.reload()
    await expect(page.getByText('Saved — phrases will be translated into French.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Français/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('changing your mind replaces the choice rather than adding to it', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await page.getByRole('button', { name: /Deutsch/ }).click()
    await expect(page.getByText('Saved — phrases will be translated into German.')).toBeVisible()
    await page.getByRole('button', { name: /Italiano/ }).click()

    await expect(page.getByText('Saved — phrases will be translated into Italian.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Deutsch/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})
