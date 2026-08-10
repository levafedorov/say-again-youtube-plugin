import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSignedIn, seedCards, makeCard, makeCards, configureBackend, storageSet, backendState } from './helpers'

// Redesign surfaces that only the shipping CardsPanel / PlayerBanner expose (the
// legacy MVP sidebar carried these before, but it's hidden outside --mode e2e). All
// against the sized-player snapshot that renders the control-bar Cards button + the
// slide-in panel + the player banner.
const FIXTURE = 'youtube-watch-player-cards'
const PRO_PROFILE = { native_language: null, hover_to_pause: false, subscription_status: 'active', card_limit: null }
const FREE_PROFILE = { native_language: null, hover_to_pause: false, subscription_status: 'free', card_limit: 100 }

// Open the redesign cards panel from the control-bar Cards button (not the legacy sidebar).
async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

// ── Story 4.3 in the redesign: Manage subscription lives in the CardsPanel account menu ──
test.describe('redesign account menu — Manage subscription (4.3)', () => {
  test('a pro user opens the Stripe billing portal from the cards-panel account menu', async ({ openWatch, context, request }) => {
    await configureBackend(request, {
      profile: PRO_PROFILE,
      billing: { mode: 'ok', url: 'https://billing.stripe.com/session/test' },
    })
    await seedSignedIn(context, { pro: true })
    await seedCards(context, makeCards(2))
    // Stub the portal URL so the opened tab loads cleanly.
    await context.route('https://billing.stripe.com/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>Portal</title>ok' }),
    )

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await page.getByRole('button', { name: 'Account', exact: true }).click()

    const [portalTab] = await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('menuitem', { name: 'Manage subscription' }).click(),
    ])
    await expect(portalTab).toHaveURL(/billing\.stripe\.com/)
  })

  test('a free user sees Go Pro, not Manage subscription', async ({ openWatch, context, request }) => {
    await configureBackend(request, { profile: FREE_PROFILE })
    await seedSignedIn(context, { pro: false })
    await seedCards(context, makeCards(2))

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await page.getByRole('button', { name: 'Account', exact: true }).click()

    await expect(page.getByRole('menuitem', { name: 'Go Pro' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Manage subscription' })).toHaveCount(0)
  })

  test('a portal failure shows a non-blocking notice and opens no tab', async ({ openWatch, context, request }) => {
    await configureBackend(request, { profile: PRO_PROFILE, billing: { mode: 'unavailable' } })
    await seedSignedIn(context, { pro: true })
    await seedCards(context, makeCards(2))

    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Manage subscription' }).click()

    await expect(
      page.getByText('Subscription management is temporarily unavailable — try again in a moment.'),
    ).toBeVisible()
    expect(context.pages().some((p) => p.url().includes('billing.stripe.com'))).toBe(false)
  })
})

// ── AC15 in the redesign: an involuntary sign-out surfaces a player banner ──
test.describe('redesign player banner — session lost (AC15)', () => {
  // Trigger an involuntary sign-out DETERMINISTICALLY: sign in cleanly first (so the
  // content's session listener is registered), then flip the backend so the next
  // profile pull fails auth AND the refresh is rejected, then simulate a foreground
  // return (window focus → useForegroundRefresh re-pulls the profile). That pull 401s →
  // refresh 401s → involuntary sign-out → broadcast('expired') → the listener raises the
  // prompt. (Relying on the MOUNT pull is racy: the sign-out can fire from the worker's
  // startup before any content listener exists, so the 'expired' broadcast is missed.)
  async function seedSignedInThenKillSession(
    page: import('@playwright/test').Page,
    request: import('@playwright/test').APIRequestContext,
  ) {
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    // Wait for the clean mount profile pull (backend still 'accept') so we don't race it.
    await expect.poll(async () => (await backendState(request)).counts.profileGet).toBeGreaterThanOrEqual(1)
    await configureBackend(request, { auth: { mode: 'reject-always', refreshMode: 'unauthenticated' } })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }

  test('an involuntary sign-out shows the "session ended" banner; dismiss clears it', async ({ openWatch, context, request }) => {
    await seedSignedIn(context, { pro: false })
    const page = await openWatch(FIXTURE)
    await seedSignedInThenKillSession(page, request)

    await expect(page.getByText('Your session ended — sign in again')).toBeVisible({ timeout: 15_000 })

    await page.getByRole('button', { name: 'Dismiss' }).click()
    await expect(page.getByText('Your session ended — sign in again')).toHaveCount(0)
  })

  test('the banner Sign in action opens the auth page in a new tab', async ({ openWatch, context, request }) => {
    await seedSignedIn(context, { pro: false })
    const page = await openWatch(FIXTURE)
    await seedSignedInThenKillSession(page, request)

    await expect(page.getByText('Your session ended — sign in again')).toBeVisible({ timeout: 15_000 })

    const [authTab] = await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ])
    await expect(authTab).toHaveURL(/auth\.html/)
  })
})

// ── Exhausted-retry translation: a stuck card offers Retry instead of "Translating…" ──
test.describe('redesign cards — exhausted-retry translation (Retry)', () => {
  test('a card at the retry cap shows "Translation failed" + Retry, and Retry re-translates it', async ({ openWatch, context }) => {
    const card = makeCard(1, { translation: null, translation_status: 'pending', translation_lang: 'es' })
    // Seed the card AND the backoff bookkeeping (at the attempt cap) in ONE atomic
    // write. A separate later write would race: the worker's card-watch retry pass
    // would translate the card before the retry entry lands, so it would never stall.
    await storageSet(context, {
      cards: [card],
      // v:3 is CARDS_SCHEMA_VERSION and is what `seedCards` writes. This said `v: 1`
      // until 2026-08-10, which asks the storage migration to run over the fixture on
      // read — so the spec could assert against something other than what it seeded.
      // (The `translation-retry$` below really is version 1; that one is correct.)
      cards$: { v: 3 },
      'translation-retry': { [card.id]: { attempts: 6, nextAttemptAt: 0 } },
      'translation-retry$': { v: 1 },
    })

    const page = await openWatch(FIXTURE)
    await openPanel(page)

    await expect(page.getByText('Translation failed')).toBeVisible()

    // Retry → the worker clears the entry and runs an immediate pass; translate 'ok'
    // (the default) fills the translation in.
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText('[es] seeded phrase 1')).toBeVisible()
  })
})
