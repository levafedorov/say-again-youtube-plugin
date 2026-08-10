import { test, expect } from './fixtures'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import {
  backendState,
  configureBackend,
  makeCard,
  readCards,
  releaseHeldCards,
  seedCards,
  seedSettings,
  seedSignedIn,
  selectCaption,
  type SeedCard,
} from './helpers'

// DW-51 / batch item C, AC-C.1 + AC-C.4 — a card saved while a cloud sync is mid-flight.
//
// THE STORY. A signed-in learner tidies their deck: they delete one card, which quietly
// starts a sync. That sync uploads the delete and then goes off to download the cloud's
// card list. While it is still downloading, the learner grabs a new line from the
// subtitles and saves it. Two things must be true. The new card must stay on the screen —
// it used to vanish for up to a minute, because the download that came back did not know
// about it and replaced the local list wholesale. And the learner's cloud must catch up
// within seconds, not at the next minute.
//
// WHY THIS IS AN E2E TEST AND CANNOT BE A UNIT TEST. The two halves live in two different
// places, and only one of them is reachable from a unit test:
//
//   • The card surviving is `lib/sync/sync-engine.ts` — it re-reads the outbox immediately
//     before overwriting the local list and SKIPS the overwrite if anything is queued.
//     That half has its own unit tests (`sync-engine.hydration-race.test.ts`).
//   • Skipping is only harmless because a real sync follows AT ONCE, and that "at once" is
//     produced entirely by `entrypoints/background.ts`: the outbox watch wakes `runSync`,
//     the in-flight guard records that a sync was asked for during the pass, and the
//     trailing check at the end of the pass runs a second pass immediately instead of
//     waiting for the one-minute `cards-sync` alarm. That file is unreachable by unit
//     tests — it says so itself, repeatedly — so this spec is the only thing standing over
//     it. Delete the trailing chase and the user waits the same minute as before, for a
//     new reason, with every unit test still green.
//
// The second test below is therefore the load-bearing one: it is written to go RED when the
// chase alone is removed, not merely when sync breaks altogether. Both halves were checked
// by breaking them, one at a time, and the outcomes are recorded in COVERAGE.md — remove
// the outbox re-read and the FIRST test fails on a flicker in the presence log; remove the
// chase and the SECOND fails on its deadline (and the first on its positive control, which
// is unavoidable and is explained where that assertion lives).

const FIXTURE = 'youtube-watch-player-cards'
const CAPTION = 'Hello there general Kenobi'
const FREE_PROFILE = {
  native_language: 'en',
  hover_to_pause: false,
  subscription_status: 'free',
  card_limit: 100,
}

// ── The numbers, and why they are these numbers ───────────────────────────────
//
// Once a pass ends, exactly two things can start the next one: the trailing chase (at
// once) or the `cards-sync` alarm. `browser.alarms` cannot go below one minute — the
// portable floor `ensureSyncAlarm` is written to — so the two candidate answers are
// ~0 ms and ~60 000 ms apart, and any deadline strictly between them is a correct test.
// That is an unusually roomy gap, so both numbers below sit far from BOTH edges instead
// of being pushed up against one.
//
// 15 s is a quarter of the alarm floor. If the chase is deleted, the earliest possible
// follow-up `GET /cards` is still ~45 s past this deadline, so the test cannot go green by
// accidentally catching the alarm. And it is twenty times the chase's real cost: the whole
// second pass — a storage read, a `POST /cards` and a `GET /cards` against localhost, plus
// whatever the service worker happened to be doing — measured between 77 ms and 739 ms
// across runs on the machine this was written on. A tenfold spread on an IDLE machine is
// exactly why the bound is not tightened: the spec prints the figure on every run (see
// below), so drift stays visible without the deadline having to chase it. Every value
// under a minute catches precisely the same regression, so a tighter bound buys no
// coverage and buys flakes.
const CHASE_DEADLINE_MS = 15_000

// How long the saved card is watched after the download is let go. The pass decides
// skip-or-hydrate within milliseconds of the fetch resolving, and the chase pass behind it
// finishes well inside a second, so four seconds covers both. It is a WATCH window, not a
// sleep: see `watchPhrasePresence` for why a sampled check would not do.
const WATCH_WINDOW_MS = 4_000

// Two cards that are already settled: translated, so nothing in the translation retry pass
// ever touches them. `makeCard(2)` is the newer of the two and therefore the top of the
// newest-first deck, which is the one the Delete control below belongs to.
//
// The translation text deliberately does NOT repeat the phrase: a card renders its phrase
// and its translation as two separate lines, so `[en] <phrase>` would make every
// `getByText(phrase)` match twice and trip strict mode on a card that is merely furniture.
//
// **THE `id` MUST BE A REAL UUID, and this cost the spec an afternoon.** `makeCard` mints
// `seed-0001`, which is fine for LOCAL seeding — nothing validates what is already on disk
// — but the shared `CardSchema` checks `id` with `z.uuid()`, and `listCards` validates every
// item of `GET /cards` against it. One bad id and the whole list is a contract mismatch, so
// the pass simply SKIPS hydration and reports nothing to the screen. Every assertion here
// still passed, because "the card did not disappear" is trivially true when nothing was
// ever downloaded — the test was green and empty. Anything that seeds cards into the fake
// CLOUD and expects a hydrate has to use real uuids; see COVERAGE.md.
const settled = (i: number, id: string, text: string): SeedCard =>
  makeCard(i, {
    id,
    phrase_text: text,
    translation: 'already translated',
    translation_status: 'done',
    translation_lang: 'en',
  })
const KEEP = settled(1, '11111111-1111-4111-8111-111111111111', 'a line already in the deck')
const TIDY = settled(2, '22222222-2222-4222-8222-222222222222', 'the line the learner tidies away')
// THE POSITIVE CONTROL. Dropped into the CLOUD alone while the download is held, as though
// the learner's phone had saved it a moment ago. Without it the list coming back would be
// one the screen already agrees with, the hydration would change nothing visible, and
// "the saved card did not disappear" would be true for the wrong reason — which is exactly
// the state this spec was in before the uuid trap above was found. Its arrival on screen is
// what proves a hydration really landed, so the survival claim was tested against a real
// overwrite rather than against nothing.
const FROM_PHONE = settled(3, '33333333-3333-4333-8333-333333333333', 'a line saved on their phone')

/**
 * Start recording whether `phrase` is on screen — continuously, from this moment on.
 *
 * A polled `toBeVisible()` would not do, and the defect itself is the reason. Without the
 * outbox re-read the card is wiped by the hydration and then PUT BACK by the pass right
 * behind it, so a check every few hundred milliseconds is most likely to see a card that
 * was there before and is there after, and report success. This observer fires on every
 * DOM mutation inside the extension's (open) shadow root, and a 25 ms timer covers the
 * case where the text leaves without a mutation it is watching. Both write into one
 * transition log, so the assertion becomes "it was never absent" rather than "it was
 * present whenever we happened to look".
 */
async function watchPhrasePresence(page: Page, phrase: string): Promise<void> {
  await page.evaluate((needle) => {
    const root = document.querySelector('say-again-ui')?.shadowRoot
    if (!root) throw new Error('the extension has not mounted — there is nothing to watch')
    const log: boolean[] = []
    ;(window as unknown as { __saPresence?: boolean[] }).__saPresence = log
    const sample = () => {
      const present = (root.textContent ?? '').includes(needle)
      if (log.length === 0 || log[log.length - 1] !== present) log.push(present)
    }
    sample()
    new MutationObserver(sample).observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    setInterval(sample, 25)
  }, phrase)
}

/** The transitions seen since `watchPhrasePresence`. `[true]` means "never left the screen". */
function presenceLog(page: Page): Promise<boolean[]> {
  return page.evaluate(
    () => (window as unknown as { __saPresence?: boolean[] }).__saPresence ?? [],
  )
}

/**
 * Drive the learner up to the exact instant DW-51 is about, and stop there: a sync pass
 * that has already flushed its outbox and is now WAITING on `GET /cards`, with the deck
 * open, the newly saved phrase on screen, and the presence watcher running.
 *
 * Nothing here is simulated. The sync starts because the learner deleted a card, and the
 * op that lands mid-flight is there because the learner saved a phrase — the same two
 * buttons a person presses.
 */
async function saveAPhraseIntoAHeldSync(
  openWatch: (fixture?: string, videoId?: string) => Promise<Page>,
  context: BrowserContext,
  request: APIRequestContext,
): Promise<Page> {
  await configureBackend(request, {
    profile: FREE_PROFILE,
    // The cloud holds the same two cards as local storage. For a signed-in user the cloud
    // decides which cards exist, so a deck seeded only locally would (correctly) be wiped
    // before the scenario could start — the same trap `review-sync.spec.ts` documents.
    cards: [KEEP, TIDY],
    // Nothing here is about translation, and a SUCCESSFUL translation is not inert: when
    // one completes, `background.ts` re-enqueues the card onto the outbox so the cloud copy
    // gets the text. That would drop an extra op into the very window this spec measures,
    // from nobody's hand. A 503 leaves the new card `pending` with its retry a minute out —
    // past everything below — so the only outbox writes in this test are the learner's two.
    translate: { mode: 'unavailable' },
  })
  await seedSignedIn(context, { pro: false, nativeLanguage: 'en' })
  // A native language is set, so a selection opens the capture popup rather than the
  // first-run language window (whose backdrop would swallow the Save click).
  await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
  await seedCards(context, [KEEP, TIDY])

  const page = await openWatch(FIXTURE)
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Cards' }).click()
  await expect(page.getByText(TIDY.phrase_text)).toBeVisible()

  // From here on the fake backend catches every `GET /cards` and holds it open.
  await configureBackend(request, { cardsGet: { mode: 'hold' } })

  // The learner deletes the top card. That enqueues a delete op, which wakes the worker,
  // which uploads the delete and then goes to fetch the cloud list — and it is that fetch
  // we are holding.
  await page.getByRole('button', { name: 'Delete card' }).first().click()
  await expect(page.getByText(TIDY.phrase_text)).toHaveCount(0)

  // Wait for the pass to really be inside its download. Polling the backend for a held
  // request is the whole reason the hold mode exists: a sleep here would be a guess, and a
  // guess that ran early would test nothing at all.
  await expect
    .poll(async () => (await backendState(request)).cardsGetHeld ?? 0, {
      timeout: CHASE_DEADLINE_MS,
      intervals: [100],
      message: 'the sync pass never reached its GET /cards, so there was no window to save into',
    })
    .toBe(1)

  // Meanwhile their phone saves a line, so the list now stuck in flight genuinely carries
  // something the screen has never seen. See `FROM_PHONE` — this is what stops the whole
  // spec from passing vacuously.
  await configureBackend(request, { cards: [KEEP, FROM_PHONE] })

  // …and NOW the learner saves a phrase, with the download still in flight.
  await selectCaption(page)
  await page.getByRole('button', { name: 'Save' }).click()
  // The learner dismisses the popup (Escape — Story 1.2). Not tidiness: the popup shows
  // the phrase too, and it stays open after a save, so leaving it up would let "the phrase
  // is on screen" be true because of the POPUP rather than because of the deck — and the
  // deck is the thing the card was supposed to vanish from.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Saved phrase' })).toHaveCount(0)

  await expect(page.locator('say-again-ui').getByText(CAPTION)).toBeVisible()
  await watchPhrasePresence(page, CAPTION)

  // The card is on screen and the sync is still stuck mid-download — the state DW-51 broke.
  expect((await backendState(request)).cardsGetHeld).toBe(1)
  return page
}

test.describe('a card saved while the cloud list is downloading (DW-51 / AC-C.1, AC-C.4)', () => {
  // The tests wait on background sync passes and then watch the screen for a few seconds.
  // Comfortably inside the default 30 s each, but the group is given room so a slow first
  // mount plus the watch window cannot end a run on the clock rather than on a fact.
  test.describe.configure({ timeout: 90_000 })

  test('the phrase the learner just saved never disappears when the download lands (AC-C.1)', async ({
    openWatch,
    context,
    request,
  }) => {
    const page = await saveAPhraseIntoAHeldSync(openWatch, context, request)

    // The download finally lands. Its list is the cloud's, and the cloud has never heard of
    // the phrase just saved — this is the exact list that used to overwrite it away.
    const { released } = await releaseHeldCards(request)
    expect(released).toBe(1)

    await page.waitForTimeout(WATCH_WINDOW_MS)

    // `[true]` and nothing else: present when the watch began, present at every mutation
    // and every 25 ms tick since. A `false` anywhere in this log is the bug — including the
    // brief one, where the card came back on the next pass and the learner saw a flicker.
    expect(
      await presenceLog(page),
      'the saved phrase left the screen at least once after the cloud list arrived',
    ).toEqual([true])
    await expect(page.locator('say-again-ui').getByText(CAPTION)).toBeVisible()

    // THE POSITIVE CONTROL, checked LAST because it is what makes the line above mean
    // anything: the phone's line is in the cloud and nowhere else, so seeing it on screen
    // proves a hydration genuinely ran and genuinely replaced the local list — the very
    // event the saved card had to survive. Without this, a build where hydration never
    // happens at all (a rejected list, a broken fetch) passes every assertion above while
    // proving nothing, which is precisely the state this spec was in until the uuid trap
    // above was found.
    //
    // It is NOT independent of the second test, and that is unavoidable rather than
    // careless: the pass under test deliberately does NOT hydrate (AC-C.3), so the only
    // hydration that can ever be observed here is the one the chase performs. Hence the
    // message — with the chase removed, THIS is the assertion that fails first.
    await expect(
      page.locator('say-again-ui').getByText(FROM_PHONE.phrase_text),
      'no hydration ever landed: the line their other device saved never reached the screen. ' +
        'Either the cloud list is being rejected (check that every seeded card id is a real ' +
        'uuid — CardSchema requires it) or nothing chased the skipped pass, in which case the ' +
        'AC-C.4 test below says so plainly.',
    ).toBeVisible()

    // And the saved card survived on disk too, so this is not a stale render of a card
    // that is already gone.
    const stored = await readCards(context)
    expect(stored.map((c) => c.phrase_text)).toEqual(
      expect.arrayContaining([CAPTION, FROM_PHONE.phrase_text]),
    )
  })

  test('the sync that was skipped is retried within seconds, not at the next minute (AC-C.4)', async ({
    openWatch,
    context,
    request,
  }) => {
    const page = await saveAPhraseIntoAHeldSync(openWatch, context, request)

    const getsBeforeRelease = (await backendState(request)).counts.cardsGet
    const { released, at: releasedAt } = await releaseHeldCards(request)
    expect(released).toBe(1)

    // THE ASSERTION THIS FILE EXISTS FOR. That pass has just skipped its hydration on
    // purpose, because the learner's card was queued. The skip is only safe if the worker
    // immediately runs another pass; if it does not, the card sits unsynced until the
    // one-minute alarm — the very wait DW-51 was raised about, merely relocated. So: a
    // SECOND `GET /cards` must reach the backend well before that alarm could.
    await expect
      .poll(async () => (await backendState(request)).counts.cardsGet, {
        timeout: CHASE_DEADLINE_MS,
        intervals: [100],
        message:
          `no follow-up GET /cards within ${CHASE_DEADLINE_MS} ms of the held one being ` +
          'released. The sync pass skipped its hydration (correctly) and then nothing chased ' +
          'it, so the next one can only come from the 1-minute cards-sync alarm — read the ' +
          'trailing re-run at the end of runSync() in entrypoints/background.ts.',
      })
      .toBeGreaterThan(getsBeforeRelease)

    const after = await backendState(request)
    const chaseAt = (after.received.cardsGetAt ?? [])[getsBeforeRelease]
    expect(chaseAt, 'the backend recorded no arrival time for the follow-up GET /cards').toBeTruthy()

    // Both readings come from the fake backend's own clock, so the difference is real even
    // though neither absolute value means anything here.
    const gapMs = chaseAt - releasedAt
    console.log(`[hydration-chase] the follow-up GET /cards arrived ${gapMs} ms after the release`)
    expect(
      gapMs,
      `the follow-up sync took ${gapMs} ms — the user is waiting on the alarm, not on a chase`,
    ).toBeLessThan(CHASE_DEADLINE_MS)

    // And it was a real catch-up, not an empty round trip: the chase uploaded the card
    // first (flush before hydrate), so the phrase is now in the learner's cloud.
    const uploaded = (after.received.cards as Array<{ phrase_text?: string }>).map(
      (c) => c.phrase_text,
    )
    expect(uploaded).toContain(CAPTION)
    expect((after.cards ?? []).map((c) => c.phrase_text)).toContain(CAPTION)

    // …and the chase's own hydration really landed: the line their phone saved, which the
    // skipped pass deliberately did not apply, is on screen now — beside the card the
    // learner saved, which is still there.
    await expect(page.locator('say-again-ui').getByText(CAPTION)).toBeVisible()
    await expect(page.locator('say-again-ui').getByText(FROM_PHONE.phrase_text)).toBeVisible()
  })
})
