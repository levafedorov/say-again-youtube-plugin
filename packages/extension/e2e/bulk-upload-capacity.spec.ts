import { test, expect } from './fixtures'
import type { BrowserContext, Page } from '@playwright/test'
import {
  backendLimits,
  backendState,
  configureBackend,
  jsonByteLength,
  makeRealisticCard,
  makeRealisticCards,
  readCards,
  readUploadPendingUserIds,
  seedCards,
  type SeedCard,
} from './helpers'

// DW-147 / DD-41 — the first sign-in after a week of saving phrases signed out.
//
// The defect, as the user met it: they save phrases for a week without an account, then
// sign in, and their cards are gone. Permanently, and with nothing on screen to say so.
// The mechanism was three things in a row, none of which is visible on its own. The
// backend capped EVERY request body at 16 KB; the client is allowed to send a hundred
// cards, and a real card is around seven hundred bytes, so a full deck is ~70 KB and up.
// The upload was refused before the handler ever read it. The sign-in path awaited that
// failure, ignored it, and ran the hydrate — which treats the cloud as authoritative
// (DD-26). The cloud was empty. So was the deck, a moment later.
//
// WHY THIS FILE HAD TO BE WRITTEN AT ALL, given `merge.spec.ts` already signs in with
// sixty cards and watches them arrive: that spec passed throughout the defect's entire
// life. The fake backend had no body cap of any kind, so the harness could prove what the
// CLIENT does and could not prove what the SERVICE accepts, and sixty tiny seeded cards
// (`seeded phrase 3`, a two-word title) came to about two kilobytes anyway. The fake now
// enforces the real caps, and these cases are the ones that bite: one carries a real
// payload at the real maximum, one carries a payload no single request could hold, and the
// last makes the upload fail and then looks at whether the user still has their cards.
//
// All three drive a REAL sign-in through the auth page, because the merge fires on
// `session-established` and this is a test about that moment, not about a seeded session.

/** The snapshot with a sized player and a control bar — the one the Cards button and the
 *  panel footer need (same fixture `cards-panel.spec.ts` uses). */
const WATCH_FIXTURE = 'youtube-watch-player-cards'

/** A card the CLOUD alone has. Its own uuid range, as in `merge.spec.ts`, so a failure
 *  message says at a glance which side a card came from. */
const cloudOnlyCard = (): SeedCard =>
  makeRealisticCard(7, {
    id: 'c10dc10d-0000-4000-8000-000000000007',
    video_id: 'CLOUD',
    video_title: 'Saved On The Other Laptop',
    video_url: 'https://www.youtube.com/watch?v=CLOUD',
    phrase_text: 'a phrase this device has never seen',
  })

/** Sign in for real, through the auth page, and wait for the confirmation. */
async function signIn(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/auth.html`)
  await page.getByPlaceholder('name@email.com').fill('user@example.com')
  await page.getByPlaceholder('Password').fill('password123')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: "You're in" })).toBeVisible()
  return page
}

const ids = (cards: Array<{ id: string }>): string[] => cards.map((c) => c.id).sort()

test.describe('first sign-in with a full deck of real-sized cards (DW-147, B1)', () => {
  test('signing in after saving a hundred real phrases puts every one of them in the cloud, and the deck still holds them all', async ({
    context,
    extensionId,
    request,
  }) => {
    // A subscriber, so the account's own free-tier backstop cannot be the thing that
    // truncates this payload — the only question under test is whether the request FITS.
    // It also buys the positive control: room in the cloud for a card this device has
    // never seen, which is the only way to tell a hydrate that ran and changed nothing
    // apart from a hydrate that never ran at all (see README, "a spec that depends on a
    // hydrate needs a positive control").
    const fromTheOtherLaptop = cloudOnlyCard()
    await configureBackend(request, {
      profile: {
        native_language: null,
        hover_to_pause: false,
        subscription_status: 'active',
        card_limit: null,
      },
      cards: [fromTheOtherLaptop],
    })

    // Exactly the maximum the client is allowed to send, at the size a card really is.
    // The numbers come from the server rather than from a constant written here — see
    // `backendLimits`.
    const limits = await backendLimits(request)
    const local = makeRealisticCards(limits.maxBulkCards)
    const payloadBytes = jsonByteLength(local)

    // The fixture is worth nothing unless it is genuinely bigger than the cap the
    // pre-fix service applied to this route — pin that, so nobody shrinks it back into
    // meaninglessness without this line going red and saying why.
    expect(
      payloadBytes,
      `a hundred realistic cards must exceed the global ${limits.globalMaxBodyBytes}-byte cap`,
    ).toBeGreaterThan(limits.globalMaxBodyBytes)
    // ...and small enough that DD-41's promise still holds: a realistic hundred cards is
    // ONE request, exactly as it was before the fix. Asserted on the fixture as well as
    // counted on the wire below, so a failure says which half of the promise broke.
    expect(payloadBytes).toBeLessThan(limits.bulkChunkBudgetBytes)
    // And each card really is card-sized rather than a hundred padded blobs.
    expect(Math.round(payloadBytes / local.length)).toBeGreaterThan(600)

    await seedCards(context, local)
    await signIn(context, extensionId)

    // Every one of the hundred reached the cloud, and the card from the other laptop is
    // still there beside them — 101.
    await expect
      .poll(async () => (await backendState(request)).cardIds.length, { timeout: 20_000 })
      .toBe(limits.maxBulkCards + 1)

    const cloud = await backendState(request)
    expect(ids(cloud.received.bulk as Array<{ id: string }>)).toEqual(ids(local))
    // Nothing was refused for its size — the whole point of the fix.
    expect(cloud.counts.cardsBulkRefused).toBe(0)
    // ...and it cost ONE request, not a hundred (DD-41's chunk budget).
    expect(cloud.counts.cardsBulk).toBe(1)

    // The deck after the hydrate holds all hundred AND the card that only the cloud had.
    // That last one is the control: it can only be here because the hydrate genuinely ran.
    await expect
      .poll(async () => (await readCards(context)).length, { timeout: 20_000 })
      .toBe(limits.maxBulkCards + 1)
    const deck = await readCards(context)
    expect(ids(deck)).toEqual(ids([...local, fromTheOtherLaptop]))

    // And no upload is left outstanding, so nothing is suppressing future hydrations.
    expect(await readUploadPendingUserIds(context)).toEqual([])
  })

  test('a deck of unusually long captions is sent in several requests, newest first, and still arrives whole', async ({
    context,
    extensionId,
    request,
  }) => {
    // The other half of the fix, and the only place it is visible from outside. A larger
    // cap alone could never have closed DW-147: `CardSchema` limits no string's length, so
    // "a hundred cards" is not a bounded number of bytes in principle, and any cap is a
    // number a hundred unbounded cards can pass. The client therefore packs its upload
    // into byte-sized chunks and is PHYSICALLY unable to build a request the endpoint
    // refuses — whatever the cards contain (DD-41).
    //
    // Every other spec here, and every previous one, sends a single request. This is the
    // one that does not. The cards are long but not absurd — a dense caption line with a
    // long translation, the shape a lecture or a lyric video produces.
    const limits = await backendLimits(request)
    const longPhrase = 'a very long caption line that keeps going, '.repeat(24)
    const local = Array.from({ length: limits.maxBulkCards }, (_, i) =>
      makeRealisticCard(i + 1, { phrase_text: `${longPhrase} (${i + 1})`, translation: longPhrase }),
    )
    const payloadBytes = jsonByteLength(local)
    // Pinned, because the whole test is void if this fits in one request after all.
    expect(payloadBytes).toBeGreaterThan(limits.bulkChunkBudgetBytes)
    expect(payloadBytes).toBeLessThan(limits.bulkChunkBudgetBytes * 3)

    await seedCards(context, local)
    await signIn(context, extensionId)

    await expect
      .poll(async () => (await backendState(request)).received.bulk.length, { timeout: 20_000 })
      .toBe(limits.maxBulkCards)

    const cloud = await backendState(request)
    // More than one request, and not one of them refused — which is the point: the fake
    // holds the client to `bulkChunkBudgetBytes`, so a packer that emitted the whole array
    // would be counted here as a refusal rather than an upload.
    expect(cloud.counts.cardsBulk).toBeGreaterThan(1)
    expect(cloud.counts.cardsBulkRefused).toBe(0)
    // NEWEST FIRST, and sequentially. That ordering is a correctness requirement, not
    // tidiness: the server keeps the longest PREFIX of an incoming array that fits the
    // account's remaining free slots, so "newest wins on overflow" only survives chunking
    // if the newest cards take the slots first. The unit tests own the packer; what is
    // asserted here is the order that actually reached the wire.
    expect((cloud.received.bulk[0] as { id: string }).id).toBe(local[local.length - 1]!.id)
    expect(ids(cloud.received.bulk as Array<{ id: string }>)).toEqual(ids(local))
    // Nothing was lost on the way: every card is in the cloud, in one piece.
    expect(cloud.cardIds.sort()).toEqual(ids(local))
  })
})

test.describe('a refused upload must not be followed by a hydrate (DW-147, B3 + B4)', () => {
  // ONE test for both halves of the acceptance, because they are one moment in one
  // person's day: the upload fails, and what has to be true afterwards is that the cards
  // are still there AND that something on screen says so. Split in two, each half would
  // have to sign in again to reach the same instant, and — worse — a red run would not
  // say which of the two facts had broken without reading both names anyway. The
  // assertions are ordered data first: if the cards are gone, that is the finding, and no
  // wording on a footer would make it a smaller one.
  test('when the cloud refuses the upload, every card is still on the device and the panel says the server had a problem', async ({
    context,
    extensionId,
    openWatch,
    request,
  }) => {
    // The cloud holds ONE card this device has never seen, and that is the whole design
    // of this test: hydration is cloud-authoritative, so if it ran, the deck would BE
    // that single card and nothing else. "The deck is unchanged" is therefore a claim
    // about something that had a real, observable opportunity to change it — not the
    // vacuous kind of pass you get from asserting that nothing happened in an empty room.
    const fromTheOtherLaptop = cloudOnlyCard()
    await configureBackend(request, {
      cardsBulk: { mode: 'validation' },
      cards: [fromTheOtherLaptop],
    })

    const local = makeRealisticCards(5)
    await seedCards(context, local)
    const page = await signIn(context, extensionId)

    // The upload was attempted and the endpoint refused it...
    await expect
      .poll(async () => (await backendState(request)).counts.cardsBulk, { timeout: 20_000 })
      .toBeGreaterThan(0)
    // ...and the durable flag that suppresses hydration is armed for this account. It is
    // persisted rather than held in memory because MV3 evicts the worker constantly, and
    // a flag lost on eviction would let the very next wake-up hydrate over these cards.
    await expect
      .poll(async () => readUploadPendingUserIds(context), { timeout: 20_000 })
      .toEqual(['user-1'])

    // Give the sign-in's sync pass the full window it needs to do the damage. Two
    // seconds is far longer than the pass takes here — everything it talks to is on
    // localhost — and the pass is not on a timer: sign-in calls it directly.
    await page.waitForTimeout(2000)

    // FIRST, because it is the whole point: the user's cards are all still on the device,
    // and the cloud's card did NOT come down over them. If this line is red, that is the
    // finding, and nothing further down would make it a smaller one.
    const deck = await readCards(context)
    expect(ids(deck)).toEqual(ids(local))
    expect(deck.some((c) => c.id === fromTheOtherLaptop.id)).toBe(false)

    const s = await backendState(request)
    // And the guard sits BEFORE the download, so the card list was never even fetched.
    // This is the sharpest available reading of "the hydrate did not run": not that it ran
    // and decided to keep things, but that it never started.
    expect(s.counts.cardsGet).toBe(0)
    // The refusal did not quietly store anything either.
    expect(s.cardIds).toEqual([fromTheOtherLaptop.id])

    // ── B4: and the failure is not silent ────────────────────────────────────
    // The signal Lev chose is the cards panel's EXISTING `server-problem` footer state,
    // with its existing wording — no new string, no new component, no new permission
    // (DD-41). What that cannot do is stated plainly in the design and is worth repeating
    // here, because this test is the only place it is visible: the line lives in the
    // sidebar, so somebody who signs in on the auth tab and closes the browser sees
    // nothing until the next time they open a YouTube page. This test IS that next time.
    const watch = await openWatch(WATCH_FIXTURE)
    await watch.locator('say-again-ui').waitFor({ state: 'attached' })
    // Deliberately on a snapshot that ships NO captions, with nothing fed in. This used
    // to inject a transcript first, because the footer's order put the upload signal
    // BELOW "No subtitles here" and the assertion would otherwise have measured the
    // wrong line — which meant the test was green in a combination of conditions that
    // may never occur in life. The order now puts a failed upload first (review
    // finding; `src/lib/cards/footer-status.ts` owns it and unit-tests it), so this
    // runs in the ordinary case instead: a video with no captions, which is most of
    // them, and a user who would otherwise have been told about the captions.
    await watch.getByRole('button', { name: 'Cards' }).click()

    // Scoped to our own host: the player banner carries the same words for its own,
    // different reason (a 503 from the translation vendor), and this is about the footer.
    await expect(watch.locator('say-again-ui').getByText('Server problem')).toBeVisible()

    // The panel is showing the cards it is warning about, not an empty deck with a
    // notice over it — which would be a worse outcome than silence.
    await expect(watch.locator('say-again-ui').getByText(local[0]!.phrase_text)).toBeVisible()
  })
})
