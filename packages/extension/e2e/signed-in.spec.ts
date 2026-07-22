import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSignedIn, seedCards, makeCard, makeCards, configureBackend, readCards } from './helpers'

// Stories 3.6 / 3.7 / 4.x — the signed-in account menu, now in the redesign CardsPanel
// (the legacy sidebar's SidebarAccount was retired). A session is seeded straight into
// storage (no real auth flow), against the sized-player snapshot with the control bar.
const FIXTURE = 'youtube-watch-player-cards'

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

// The account button in the CardsPanel header (its label is "Account"); it appears once
// the account state resolves past the brief 'loading' spinner. Playwright auto-waits.
async function openAccountMenu(page: Page) {
  await openPanel(page)
  await page.getByRole('button', { name: 'Account', exact: true }).click()
}

test.describe('signed-in account menu (3.6 / 3.7 / 4.x)', () => {
  test('signed out shows a Sign in entry', async ({ openWatch }) => {
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  })

  test('a free account menu shows the email, Go Pro and Sign out (no Manage subscription)', async ({ openWatch, context }) => {
    await seedSignedIn(context, { pro: false })
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openAccountMenu(page)

    await expect(page.getByText('test@example.com')).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Go Pro' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Manage subscription' })).toHaveCount(0)
  })

  test('a pro account menu shows Manage subscription, not Go Pro', async ({ openWatch, context, request }) => {
    await configureBackend(request, {
      profile: { native_language: null, hover_to_pause: false, subscription_status: 'active', card_limit: null },
    })
    await seedSignedIn(context, { pro: true })
    await seedCards(context, makeCards(2))
    const page = await openWatch(FIXTURE)
    await openAccountMenu(page)

    await expect(page.getByRole('menuitem', { name: 'Manage subscription' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Go Pro' })).toHaveCount(0)
  })

  test('signing out reverts to signed-out and clears the card cache', async ({ openWatch, context }) => {
    await seedSignedIn(context, { pro: false })
    await seedCards(context, [makeCard(1, { phrase_text: 'cached phrase' })])
    const page = await openWatch(FIXTURE)
    await openAccountMenu(page)

    await page.getByRole('menuitem', { name: 'Sign out' }).click()

    // The account surface reverts to the guest Sign in entry, and the local card cache
    // is emptied (DD-09).
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await expect.poll(async () => (await readCards(context)).length).toBe(0)
  })
})
