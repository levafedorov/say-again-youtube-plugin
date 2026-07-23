import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import {
  seedCards,
  makeCards,
  seedSettings,
  seedSignedIn,
  configureBackend,
  storageGetAll,
  dragSelectCaption,
} from './helpers'

// Story 6.4 — the redesign settings window: a centered in-page window over a dimmed
// background, opened from the CardsPanel header gear, with a language sub-screen and a
// Pause-on-hover toggle wired to the real settings store (instant + persisted). Offline
// (registered) dims the controls and shows a "Not synced" footer. All against the local
// `youtube-watch-player-cards` snapshot.
const FIXTURE = 'youtube-watch-player-cards'

async function openSettings(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click() // open the panel
  await page.getByRole('button', { name: 'Settings' }).first().click() // header gear
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
}

test.describe('settings window (6.4)', () => {
  test('the cards-panel gear opens the settings window over a dimmed background (AC-37)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    // It contains the native-language row + the Pause-on-hover toggle.
    await expect(page.getByRole('button', { name: /Your language/ })).toBeVisible()
    await expect(page.getByText('Pause on hover')).toBeVisible()
    await expect(page.getByRole('switch')).toBeVisible()
  })

  test('choosing a language in the sub-screen applies + persists it (AC-38 / AC-39)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    await seedSettings(context, { hover_to_pause: false, native_language: null })
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: /Your language/ }).click() // open sub-screen
    await dialog.getByPlaceholder('Start typing a language…').fill('Russian')
    await dialog.getByRole('button', { name: 'Russian' }).click()

    // Back on the main view, the row reflects the choice in its native script.
    await expect(dialog.getByText('Русский')).toBeVisible()
    // Persisted to local settings (anonymous path).
    await expect
      .poll(async () => (await storageGetAll(context)).settings)
      .toMatchObject({ native_language: 'ru' })
  })

  test('toggling Pause on hover applies + persists it', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    const toggle = page.getByRole('switch')
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect
      .poll(async () => (await storageGetAll(context)).settings)
      .toMatchObject({ hover_to_pause: true })
  })

  test('opens with Pause on hover ON by default; toggling OFF persists across a reload (6.2 AC-63)', async ({ openWatch, context }) => {
    // Fresh install (no settings seeded) → the 6.2 default is ON (the rolling strip
    // moves, so pause-on-hover is what makes a phrase selectable). Toggling OFF sticks
    // and survives a reload. (Migrated from the retired settings.spec.)
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    const toggle = page.getByRole('switch')
    await expect(toggle).toBeChecked() // fresh-install default is ON
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect
      .poll(async () => (await storageGetAll(context)).settings)
      .toMatchObject({ hover_to_pause: false })

    await page.reload()
    // The panel re-opens from its persisted state, so open Settings DIRECTLY — calling
    // openSettings() would click Cards and toggle the already-open panel shut.
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    await expect(page.getByRole('switch')).not.toBeChecked() // restored OFF
  })

  test('the language sub-screen lists only translatable languages (no fi/el/he/vi)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: /Your language/ }).click()

    // Finnish was in the component's old hardcoded default but is NOT translatable
    // (not in SUPPORTED_LANGUAGES), so it must not appear.
    await dialog.getByPlaceholder('Start typing a language…').fill('Finnish')
    await expect(dialog.getByText('Nothing found')).toBeVisible()
    // A real translatable language still resolves.
    await dialog.getByPlaceholder('Start typing a language…').fill('German')
    await expect(dialog.getByRole('button', { name: 'German' })).toBeVisible()
  })

  test('the sub-screen back arrow returns to the main settings view', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)
    const dialog = page.getByRole('dialog', { name: 'Settings' })

    await dialog.getByRole('button', { name: /Your language/ }).click()
    await expect(dialog.getByPlaceholder('Start typing a language…')).toBeVisible()
    await dialog.getByRole('button', { name: 'Back' }).click()
    // Back on the main view: the toggle is visible again, the search box is gone.
    await expect(page.getByText('Pause on hover')).toBeVisible()
    await expect(dialog.getByPlaceholder('Start typing a language…')).toHaveCount(0)
  })

  test('Esc closes the settings window', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  })

  test('opening settings while the first-run window is up shows only one dialog (mutual exclusion)', async ({ openWatch, context }) => {
    // No language → a capture opens the first-run window; the cards panel is already open.
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'Cards' }).click() // open the panel first
    await dragSelectCaption(page)
    await expect(page.getByRole('dialog', { name: 'Choose your language' })).toBeVisible()

    // Now open settings from the panel gear — the first-run window must yield.
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Choose your language' })).toHaveCount(0)
  })

  test('cloud settings appear after sign-in (down-sync)', async ({ openWatch, context, request }) => {
    // The cloud profile carries a native language + hover-to-pause ON; after sign-in the
    // settings window reflects both (Story 3.7 down-sync). Migrated from signed-in.spec.
    await configureBackend(request, {
      profile: { native_language: 'ru', hover_to_pause: true, subscription_status: 'free', card_limit: 100 },
    })
    await seedSignedIn(context, { pro: false })
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    await expect(page.getByRole('switch')).toBeChecked() // hover-to-pause from cloud
    // The language row reflects the cloud native language in its native script.
    await expect(page.getByRole('dialog', { name: 'Settings' }).getByText('Русский')).toBeVisible()
  })

  test('a registered user who is offline sees read-only controls + a "Not synced" note', async ({ openWatch, context, request }) => {
    await configureBackend(request, { profileGet: { mode: 'unavailable' } }) // 503 → editable=false
    await seedSignedIn(context, { pro: false })
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openSettings(page)

    // The offline footer note and dimmed/disabled controls (Story 3.7 AC4, restyled).
    await expect(page.getByText('Not synced')).toBeVisible()
    await expect(page.getByText("Settings work when you're online")).toBeVisible()
    await expect(page.getByRole('switch')).toBeDisabled()
  })
})
