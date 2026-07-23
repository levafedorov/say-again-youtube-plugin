import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedSignedIn, configureBackend, backendState } from './helpers'

// Story 3.6 — transparent token refresh on 401. On mount the worker makes authed calls
// (GET /profile); the fake backend rejects the seeded token until a refresh happens,
// letting us drive each branch of the refresh state machine. The deterministic signed-in
// vs signed-out signal is the CardsPanel account surface (the sidebar was retired): the
// "Account" button when signed in, the guest "Sign in" button when signed out.
const FIXTURE = 'youtube-watch-player-cards'

async function openPanel(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
}

test.describe('token refresh on 401 (3.6)', () => {
  test('an expired token is transparently refreshed once and the user stays signed in', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-until-refresh', refreshMode: 'ok' } })
    await seedSignedIn(context)
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible()
    // Several authed calls 401'd but they share ONE refresh (single-flight).
    await expect.poll(async () => (await backendState(request)).counts.refresh).toBe(1)
  })

  test('a definitively rejected refresh signs the user out', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-until-refresh', refreshMode: 'unauthenticated' } })
    await seedSignedIn(context)
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    // Scope to the panel host: an involuntary sign-out may also raise the player banner
    // (in #movie_player), whose "Sign in" action would otherwise collide (strict mode).
    await expect(page.locator('say-again-ui').getByRole('button', { name: 'Sign in' })).toBeVisible()
  })

  test('an unreachable refresh keeps the user working (no sign-out)', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-until-refresh', refreshMode: 'unavailable' } })
    await seedSignedIn(context)
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible()
  })

  test('a retry still 401 after a successful refresh signs out with no second refresh', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-always', refreshMode: 'ok' } })
    await seedSignedIn(context)
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    // Scope to the panel host: an involuntary sign-out may also raise the player banner
    // (in #movie_player), whose "Sign in" action would otherwise collide (strict mode).
    await expect(page.locator('say-again-ui').getByRole('button', { name: 'Sign in' })).toBeVisible()
    await expect.poll(async () => (await backendState(request)).counts.refresh).toBe(1)
  })
})
