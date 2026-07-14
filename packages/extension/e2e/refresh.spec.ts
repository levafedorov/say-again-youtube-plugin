import { test, expect } from './fixtures'
import { openSidebar, seedSignedIn, configureBackend, backendState } from './helpers'

const SESSION_LOST = 'Your session ended.'
// The deterministic outcome of a forced sign-out is the header reverting to the
// signed-out entry (the "Your session ended." prompt depends on a broadcast that
// races the initial mount, so we assert the header, not the prompt, for sign-out).
const SIGN_IN_ENTRY = 'Sign in / Sign up'

// Story 3.6 — transparent token refresh on 401. On mount the worker makes
// authed calls (GET /profile); the fake backend rejects the seeded token until a
// refresh happens, letting us drive each branch of the refresh state machine.
test.describe('token refresh on 401 (3.6)', () => {
  test('an expired token is transparently refreshed once and the user stays signed in', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-until-refresh', refreshMode: 'ok' } })
    await seedSignedIn(context)
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
    await expect(page.getByText(SESSION_LOST)).toHaveCount(0)
    // Several authed calls 401'd but they share ONE refresh (single-flight).
    await expect.poll(async () => (await backendState(request)).counts.refresh).toBe(1)
  })

  test('a definitively rejected refresh signs the user out', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-until-refresh', refreshMode: 'unauthenticated' } })
    await seedSignedIn(context)
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await expect(page.getByRole('button', { name: SIGN_IN_ENTRY })).toBeVisible()
  })

  test('an unreachable refresh keeps the user working (no sign-out)', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-until-refresh', refreshMode: 'unavailable' } })
    await seedSignedIn(context)
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
    await expect(page.getByText(SESSION_LOST)).toHaveCount(0)
  })

  test('a retry still 401 after a successful refresh signs out with no second refresh', async ({ openWatch, context, request }) => {
    await configureBackend(request, { auth: { mode: 'reject-always', refreshMode: 'ok' } })
    await seedSignedIn(context)
    const page = await openWatch('youtube-watch-player')
    await openSidebar(page)

    await expect(page.getByRole('button', { name: SIGN_IN_ENTRY })).toBeVisible()
    await expect.poll(async () => (await backendState(request)).counts.refresh).toBe(1)
  })
})
