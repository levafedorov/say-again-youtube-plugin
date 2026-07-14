import { test, expect } from './fixtures'
import { openSidebar, seedSignedIn, configureBackend } from './helpers'

const PRO_PROFILE = { native_language: null, hover_to_pause: false, subscription_status: 'active', card_limit: null }

// Stories 4.2 / 4.3 — subscription management (Stripe portal) + upgrade entry.
test.describe('subscription management & upgrade (4.2 / 4.3)', () => {
  test('a pro user opens the Stripe billing portal in a new tab', async ({ openWatch, context, request }) => {
    await configureBackend(request, {
      profile: PRO_PROFILE,
      billing: { mode: 'ok', url: 'https://billing.stripe.com/session/test' },
    })
    await seedSignedIn(context, { pro: true })
    // Stub the portal URL so the opened tab loads cleanly.
    await context.route('https://billing.stripe.com/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>Portal</title>ok' }),
    )

    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Pro account menu' }).click()

    const [portalTab] = await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('menuitem', { name: 'Manage subscription' }).click(),
    ])
    await expect(portalTab).toHaveURL(/billing\.stripe\.com/)
  })

  test('no billing account (404) shows a non-blocking error and opens no tab', async ({ openWatch, context, request }) => {
    await configureBackend(request, { profile: PRO_PROFILE, billing: { mode: 'not_found' } })
    await seedSignedIn(context, { pro: true })

    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)
    await page.getByRole('button', { name: 'Pro account menu' }).click()
    await page.getByRole('menuitem', { name: 'Manage subscription' }).click()

    await expect(page.getByText("Couldn't open subscription management — try again.")).toBeVisible()
    // No portal tab was opened.
    expect(context.pages().some((p) => p.url().includes('billing.stripe.com'))).toBe(false)
  })

  test('Upgrade shows a non-blocking unavailable notice when no payment link is configured', async ({ openWatch }) => {
    // The e2e build has no WXT_STRIPE_PAYMENT_LINK, so the worker refuses to open a tab.
    const page = await openWatch('youtube-watch-player') // anonymous
    await openSidebar(page)
    await page.getByRole('button', { name: 'Upgrade for unlimited cards' }).click()

    await expect(page.getByText('Upgrade is temporarily unavailable.')).toBeVisible()
  })
})
