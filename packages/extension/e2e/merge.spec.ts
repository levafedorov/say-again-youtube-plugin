import { test, expect } from './fixtures'
import { seedCards, makeCard, makeCards, storageSet, backendState, configureBackend } from './helpers'

// The id `makeCard(i)` mints, quoted back for the assertions below rather than written out:
// it is a uuid because `CardSchema` requires one of every card in a `GET /cards` list, and
// spelling one out by hand in an assertion is how a rename goes unnoticed.
const localId = (i: number) => makeCard(i).id
// The ids of the cards that are ALREADY in the cloud in the second test. A separate range
// from `localId` so a failure says at a glance which side a card came from — and a real
// uuid for the same reason `makeCard` mints one (see helpers.ts).
const cloudId = (i: number) => `c10dc10d-0000-4000-8000-${String(i).padStart(12, '0')}`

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
      .toEqual([localId(1), localId(2), localId(3)].sort())
  })
})

// 2026-07-22 fix: a free account must never exceed its 100-card limit after a sign-in
// merge. Before the fix, the bulk-upload path ignored the limit, so "cards already in
// the cloud" + "incoming local cards" could push a free account past 100. Now the
// server (mirrored here by the fake backend) keeps existing cloud cards and fills only
// the remaining free slots with the NEWEST incoming local cards.
test.describe('sign-in merge — free-account card limit (100)', () => {
  test('cloud already has 60 cards + 60 local on sign-in → the deck caps at 100, oldest local dropped', async ({
    context,
    extensionId,
    request,
  }) => {
    // 60 cards already in the cloud (as if synced from another device), older timestamps.
    const cloud = Array.from({ length: 60 }, (_, i) =>
      makeCard(i + 1, {
        id: cloudId(i + 1),
        video_id: 'CLOUD',
        video_title: 'Cloud Video',
        video_url: 'https://www.youtube.com/watch?v=CLOUD',
        phrase_text: `cloud phrase ${i + 1}`,
        created_at: new Date(Date.UTC(2025, 0, 1, 0, 0, i + 1)).toISOString(),
        translation: 'x',
        translation_status: 'done',
        translation_lang: 'es',
      }),
    )
    await configureBackend(request, { cards: cloud })

    // 60 local cards (newer timestamps than the cloud set): localId(1)..localId(60).
    await seedCards(context, makeCards(60, { translation: 'x', translation_status: 'done', translation_lang: 'es' }))

    const page = await context.newPage()
    await page.goto(`chrome-extension://${extensionId}/auth.html`)
    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByPlaceholder('Password').fill('password123')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: "You're in" })).toBeVisible()

    // The sign-in bulk-upload fires asynchronously; poll the fake backend until the
    // cloud settles. We assert the CLOUD state here because the cap is applied
    // server-side on the bulk, which is what this test is about.
    //
    // This comment used to add "and the local deck is NOT observable in an e2e window,
    // because the down-sync hydrate is alarm-driven". That was half true and the wrong
    // half was load-bearing: until DW-131 was fixed the seeds carried invalid ids, so
    // the hydrate was not merely late — `listCards` rejected the whole cloud list and
    // it never ran AT ALL. It runs now, so the local deck's convergence to 100 IS
    // assertable, and a spec that wants it should add it rather than believe this note.
    await expect.poll(async () => (await backendState(request)).cardIds.length).toBe(100)

    const s = await backendState(request)
    // The client shipped all 60 local cards (newest-first) — the server did the capping.
    expect(s.received.bulk).toHaveLength(60)

    const cloudIds = new Set(s.cardIds)
    // All 60 pre-existing cloud cards are kept.
    expect(cloudIds.has(cloudId(1))).toBe(true)
    expect(cloudIds.has(cloudId(60))).toBe(true)
    // The 40 free slots go to the NEWEST local cards (localId(21)..localId(60)).
    expect(cloudIds.has(localId(60))).toBe(true) // newest local kept
    expect(cloudIds.has(localId(21))).toBe(true) // boundary kept
    // The 20 oldest local cards did not fit and were never stored in the cloud.
    expect(cloudIds.has(localId(20))).toBe(false)
    expect(cloudIds.has(localId(1))).toBe(false)
  })
})
