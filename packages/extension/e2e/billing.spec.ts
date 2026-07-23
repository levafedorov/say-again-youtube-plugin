import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSignedIn, seedCards, makeCards, configureBackend } from './helpers'

// Stories 4.2 / 4.3 — subscription management + upgrade entry, on the redesign surfaces
// (the sidebar was retired). The happy-path "pro opens the portal" is covered by
// redesign-cards-panel.spec; here are the two failure branches that spec doesn't cover.
const FIXTURE = 'youtube-watch-player-cards'
const PRO_PROFILE = { native_language: null, hover_to_pause: false, subscription_status: 'active', card_limit: null }

async function openAccountMenu(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
  await page.getByRole('button', { name: 'Account', exact: true }).click()
}

test.describe('subscription management & upgrade (4.2 / 4.3)', () => {
  test('a 404 from the portal shows the generic "try again" notice and opens no tab', async ({ openWatch, context, request }) => {
    // not_found (data drift / a cancel racing the click) → the generic message, distinct
    // from the transient 503 wording (which redesign-cards-panel covers).
    await configureBackend(request, { profile: PRO_PROFILE, billing: { mode: 'not_found' } })
    await seedSignedIn(context, { pro: true })
    await seedCards(context, makeCards(2))

    const page = await openWatch(FIXTURE)
    await openAccountMenu(page)
    await page.getByRole('menuitem', { name: 'Manage subscription' }).click()

    await expect(page.getByText("Couldn't open subscription management — try again.")).toBeVisible()
    expect(context.pages().some((p) => p.url().includes('billing.stripe.com'))).toBe(false)
  })

  test('Upgrade shows a non-blocking unavailable notice when no payment link is configured', async ({ openWatch, context }) => {
    // The e2e build has no WXT_STRIPE_PAYMENT_LINK, so the worker refuses to open a tab.
    // Anonymous at the 100-card cap → the player banner offers Go Pro; clicking it raises
    // the unavailable notice (the redesign path for the old sidebar Upgrade button).
    await seedCards(context, makeCards(100)) // anonymous, at the cap → banner Go Pro
    const page = await openWatch(FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })

    await page.getByRole('button', { name: 'Go Pro' }).click()
    await expect(page.getByText('Upgrade is temporarily unavailable.')).toBeVisible()
  })
})
