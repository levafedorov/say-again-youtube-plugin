import { test, expect } from './fixtures'
import { openSidebar, seedSignedIn, seedCards, makeCard, configureBackend, readCards } from './helpers'

// Stories 3.6 / 3.7 — signed-in account UI + cloud settings, against the fake
// backend. A session is seeded straight into storage (no real auth flow).
test.describe('signed-in account & settings (3.6 / 3.7)', () => {
  test('signed out shows the Sign in / Sign up entry', async ({ openWatch }) => {
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await expect(page.getByRole('button', { name: 'Sign in / Sign up' })).toBeVisible()
  })

  test('a free account shows the menu with Go Pro and Sign out', async ({ openWatch, context }) => {
    await seedSignedIn(context, { pro: false })
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await page.getByRole('button', { name: 'Account menu' }).click()
    await expect(page.getByText('test@example.com')).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Go Pro' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Manage subscription' })).toHaveCount(0)
  })

  test('a pro account shows Manage subscription (not Go Pro) and the PRO badge', async ({ openWatch, context, request }) => {
    await configureBackend(request, {
      profile: { native_language: null, hover_to_pause: false, subscription_status: 'active', card_limit: null },
    })
    await seedSignedIn(context, { pro: true })
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await page.getByRole('button', { name: 'Pro account menu' }).click()
    await expect(page.getByRole('menuitem', { name: 'Manage subscription' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Go Pro' })).toHaveCount(0)
  })

  test('signing out reverts to signed-out and clears the card cache', async ({ openWatch, context }) => {
    await seedSignedIn(context, { pro: false })
    await seedCards(context, [makeCard(1, { phrase_text: 'cached phrase' })])
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()

    // Header reverts, and the local card cache is emptied (DD-09).
    await expect(page.getByRole('button', { name: 'Sign in / Sign up' })).toBeVisible()
    await expect.poll(async () => (await readCards(context)).length).toBe(0)
  })

  test('cloud settings appear after sign-in (down-sync)', async ({ openWatch, context, request }) => {
    // The cloud profile has a native language + hover-to-pause ON.
    await configureBackend(request, {
      profile: { native_language: 'ru', hover_to_pause: true, subscription_status: 'free', card_limit: 100 },
    })
    await seedSignedIn(context, { pro: false })
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()

    await expect(page.getByRole('switch')).toBeChecked() // hover-to-pause from cloud
    await expect(page.getByRole('combobox')).toHaveValue('Russian') // native language from cloud
  })

  test('settings go read-only when the profile is unreachable (offline)', async ({ openWatch, context, request }) => {
    await configureBackend(request, { profileGet: { mode: 'unavailable' } })
    await seedSignedIn(context, { pro: false })
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Open settings' }).click()

    await expect(page.getByText('Settings are read-only while offline.')).toBeVisible()
    await expect(page.getByRole('switch')).toBeDisabled()
  })
})
