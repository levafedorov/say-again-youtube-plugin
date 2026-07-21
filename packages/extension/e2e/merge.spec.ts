import { test, expect } from './fixtures'
import { seedCards, makeCards, storageSet, backendState } from './helpers'

// Story 3.5 data-loss fix (2026-07-21): the sign-in merge re-uploads local cards on
// EVERY actual sign-in, not just the first. Without it, cards saved while signed-out —
// or written outside the outbox (a bulk import, which is how the bug reproduced) — were
// never re-uploaded on a later sign-in, and the sign-in hydrate (cloud-authoritative)
// silently wiped them. This drives a REAL sign-in through the auth page.
test.describe('sign-in merge — no data loss (3.5 fix)', () => {
  test('an already-merged account re-uploads its local cards on sign-in', async ({ context, extensionId, request }) => {
    // Mark user-1 already merged → the OLD one-shot merge would short-circuit and skip
    // the upload. Seed local cards with NO outbox ops (as a bulk import leaves them), so
    // the only thing that can carry them to the cloud is the re-runnable merge.
    await storageSet(context, { 'merged-user-ids': ['user-1'] })
    await seedCards(context, makeCards(3, { translation: 'x', translation_status: 'done', translation_lang: 'es' }))

    const page = await context.newPage()
    await page.goto(`chrome-extension://${extensionId}/auth.html`)
    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByPlaceholder('Password').fill('password123')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: "You're in" })).toBeVisible()

    // The re-runnable merge bulk-uploaded the local cards despite the account already
    // being merged — so the subsequent hydrate can't wipe them.
    await expect
      .poll(async () => (await backendState(request)).received.bulk.map((c) => (c as { id: string }).id).sort())
      .toEqual(['seed-0001', 'seed-0002', 'seed-0003'])
  })
})
