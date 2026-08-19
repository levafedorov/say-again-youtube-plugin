import fs from 'node:fs'
import path from 'node:path'
import { test, expect, EXTENSION_PATH } from './fixtures'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import type { AnalyticsEventRecord } from './helpers'
import {
  analyticsRequests,
  backendState,
  BACKEND_ORIGIN,
  configureBackend,
  forwardedAnalytics,
  goodbyeRequestLines,
  INSTALL_ID_RE,
  makeAnalyticsEvent,
  makeCard,
  postAnalyticsBatch,
  readAnalyticsQueue,
  readCards,
  readInstallId,
  seedAnalyticsQueue,
  seedCards,
  seedSettings,
  seedSignedIn,
  selectCaption,
  storageGetAll,
  uninstallAnswers,
} from './helpers'

// Anonymous product analytics — the TRANSPORT half (DD-32; SRS §4.19; AC-101…AC-109).
//
// What this file is about, stated before anything else, because it decides what every
// test below is allowed to claim:
//
// **This file is about the PIPE, not about how many events a capture raises.** The events
// has since wired the eleven named events at their real call sites, so one
// capture-and-save now legitimately raises `session_started`, `phrase_selected` and
// `phrase_saved` of its own. None of the transport tests has an opinion about that — a
// test here that asserted the whole array would go red the next time a call site is
// added, which teaches people to edit assertions rather than read them. So:
//
//   - **The loop test drives no seam at all.** The transport wires one call site itself —
//     `trackError` — so the first test makes our own backend answer a translation with a
//     body that breaks the contract, and follows the resulting `error_occurred` from the
//     queue on disk all the way to `POST /a/e`. Nothing is planted and nothing is faked.
//   - **The transport tests PLANT their own events** (`seedAnalyticsQueue`) because
//     batching and an outage need events under the test's control (and `trackError` is
//     bounded per code per worker lifetime, so it cannot be pressed twice). A planted
//     event carries a value no real capture produces — the `SEED_MARK` below — and each
//     test picks exactly those back out. What the call sites themselves raise is the
//     events track's coverage, not this file's; COVERAGE.md says which is which.
//   - **One exception, and it is about an event rather than the transport:** the
//     selection-counting test, which is here because it is a counting trap of the same
//     family — invisible on screen, visible only in the numbers, months later.
//
// **What drains the queue, and why a Save is the trigger.** DD-32 drains at every worker
// start, at the end of every sync pass, and on a retry alarm armed only when a drain left
// work behind. A save is the wake the product was going to make anyway (the outbox watch
// runs a pass the instant an op is enqueued), so every test here drains by saving a
// phrase — a real user action, not a nudge to an internal. It also means each drain test
// asserts the thing AC-107 cares about most for free: the save still saved.

const FIXTURE = 'youtube-watch-player'
const PANEL_FIXTURE = 'youtube-watch-player-cards'
const CAPTION = 'Hello there general Kenobi'

/** Capture the caption line and save it — one real user action, which drains the queue. */
async function captureAndSave(page: Page): Promise<void> {
  await selectCaption(page)
  await page.getByRole('dialog', { name: 'Saved phrase' }).getByRole('button', { name: 'Save' }).click()
}

// ── Telling a planted event from a real one ─────────────────────────────────
// Since the eleven events were wired at their call sites, a capture-and-save
// legitimately raises `session_started`, `phrase_selected` and `phrase_saved` of its own.
// That is the product working, and it must not be something the TRANSPORT tests have an
// opinion about: none of them is about how many events a capture raises. So the events
// they plant carry a value no real capture ever produces, and they pick exactly those
// back out. The alternative — asserting the whole array — makes every transport test fail
// the next time a call site is added, which teaches people to edit the assertion rather
// than read it.
const SEED_MARK = 4242
const isSeeded = (e: { props: Record<string, unknown> }) =>
  e.props.days_since_install === SEED_MARK || e.props.word_count === SEED_MARK

/** Two marked events, one of each shape, in a known order. */
const seedPair = () => [
  makeAnalyticsEvent('session_started', { surface: 'watch', days_since_install: SEED_MARK }),
  makeAnalyticsEvent('phrase_saved', { word_count: SEED_MARK }),
]

/** The four fields an event on the wire may carry, and no others. */
const WIRE_FIELDS = ['at', 'name', 'props', 'uuid']

/**
 * Drag-select the caption ONE selection's worth — deliberately not `selectCaption`.
 *
 * `selectCaption` polls and re-drags until the selection matches the WHOLE line, which is
 * right for a spec that needs the whole line and wrong for one that COUNTS selections: a
 * re-drag over a partial-but-real selection is a second genuine gesture and raises a
 * second genuine event, so a count taken after it could never tell the harness's doing
 * from the product's.
 *
 * The one retry that stays is the one that cannot corrupt the count: a drag that selected
 * **nothing at all** never opened the popup and therefore never raised anything, so
 * repeating it is free. Headless mouse drags do miss occasionally, and without this the
 * miss spent the dialog wait's full default 30 s and then failed — a harness flake
 * wearing a product failure's clothes, which is worse than either.
 */
async function dragCaptionOnce(page: Page): Promise<void> {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  const segment = page.locator('.ytp-caption-segment')
  await expect
    .poll(
      async () => {
        const box = await segment.boundingBox()
        if (box) {
          const midY = box.y + box.height / 2
          await page.mouse.move(box.x + 1, midY)
          await page.mouse.down()
          await page.mouse.move(box.x + box.width - 1, midY, { steps: 20 })
          await page.mouse.up()
        }
        return page.evaluate(() => window.getSelection()?.toString().trim() ?? '')
      },
      { timeout: 10_000, intervals: [150, 300, 500] },
    )
    .not.toBe('')
  await page.getByRole('dialog', { name: 'Saved phrase' }).waitFor({ timeout: 10_000 })
}

async function savedCardCount(context: BrowserContext): Promise<number> {
  return (await readCards(context)).length
}

/** The anonymous id, once the worker's start-up has minted it (it is lazy — DD-32). */
async function installId(context: BrowserContext): Promise<string> {
  await expect.poll(() => readInstallId(context), { timeout: 15_000 }).toMatch(INSTALL_ID_RE)
  return (await readInstallId(context)) as string
}

/**
 * Every DISTINCT `phrase_selected` raised so far, wherever it currently is.
 *
 * Counted across both the queue on disk and everything already delivered, because a drain
 * in flight legitimately has a copy in each — and de-duplicated by the event's own
 * `uuid`, which is exactly what that field is for. A genuine second raise mints a
 * different one, so a real duplicate survives this de-duplication and a bookkeeping
 * artefact does not.
 */
async function distinctSelections(
  context: BrowserContext,
  request: APIRequestContext,
): Promise<AnalyticsEventRecord[]> {
  const everywhere = [
    ...(await readAnalyticsQueue(context)),
    ...(await analyticsRequests(request)).flatMap((b) => b.events ?? []),
  ].filter((e) => e.name === 'phrase_selected')
  return [...new Map(everywhere.map((e) => [e.uuid ?? JSON.stringify(e), e])).values()]
}

const ingestCount = (request: APIRequestContext) =>
  expect.poll(async () => (await backendState(request)).counts.analyticsIngest ?? 0, {
    timeout: 30_000,
    intervals: [250],
  })

test.describe('anonymous analytics transport (DD-32)', () => {
  // Every test here waits on a background drain, which rides a sync pass. That is
  // normally immediate, but a pass already in flight makes the next one wait for the
  // worker's ~1 min alarm — the same honesty review-sync.spec.ts's budget is written
  // with. These are not slow tests; they are tests of an asynchronous path.
  test.describe.configure({ timeout: 120_000 })

  test('our own backend answers a translation with nonsense: the user sees a quiet notice, and a bare code reaches our analytics endpoint', async ({
    openWatch,
    context,
    request,
  }) => {
    // NOTHING is seeded into the queue in this test. The event is raised by the product,
    // by the transport's own single call site, from a condition a user can meet:
    // the backend answers 200 and the body has no translation in it.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await configureBackend(request, { translate: { mode: 'malformed' } })

    const page = await openWatch(FIXTURE)
    await selectCaption(page)

    // What the person gets: the ordinary, non-blocking notice. A broken contract is not
    // a different experience from an unavailable one (AC-107).
    const popup = page.getByRole('dialog', { name: 'Saved phrase' })
    await expect(popup.getByText('Translation unavailable')).toBeVisible()

    // AC-106, first half: the event is on DISK before anything is sent. This is what
    // makes an eviction between raising and sending survivable, and it is observable
    // exactly here — in the queue, before any drain has had a reason to run.
    await expect
      .poll(async () => (await readAnalyticsQueue(context)).map((e) => e.name), { timeout: 30_000 })
      .toContain('error_occurred')
    const [queued] = (await readAnalyticsQueue(context)).filter((e) => e.name === 'error_occurred')
    expect(queued.props.code).toBe('backend_contract_mismatch')
    expect(typeof queued.at).toBe('string')

    // Now a real save, which wakes the worker and drains.
    await popup.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => savedCardCount(context), { timeout: 10_000 }).toBe(1)

    await ingestCount(request).toBeGreaterThan(0)
    const batches = await analyticsRequests(request)
    const events = batches.flatMap((b) => b.events ?? [])
    const errors = events.filter((e) => e.name === 'error_occurred')
    // Deliberately not a count. The harness's drag-select settles over one to three
    // mouse passes, so one caption selection can produce one to three translate
    // requests and therefore that many mismatches — measured, 2026-08-02. "How many
    // times is one failure counted" is a real question and it is `trackError`'s own
    // (a unit test over the seam owns it); what is asserted here is the criterion:
    // the failure reaches us, and it reaches us as nothing but a code.
    expect(errors.length).toBeGreaterThan(0)

    // AC-101 / AC-102 observed from OUTSIDE: `error_occurred` carries exactly one
    // property, and it is the code. The call site that raised it sits next to a
    // translation, a target language and a backend URL — none of which is here.
    for (const err of errors) {
      expect(Object.keys(err.props)).toEqual(['code'])
      expect(err.props.code).toBe('backend_contract_mismatch')
    }

    // And the same claim made the blunt way, over the whole wire: nothing of the page,
    // the phrase or the request is anywhere in what we sent.
    const wire = JSON.stringify(batches)
    for (const forbidden of ['Kenobi', 'youtube.com', 'localhost', 'http', 'Capture Test Video']) {
      expect(wire, `"${forbidden}" reached the analytics endpoint`).not.toContain(forbidden)
    }

    // Note for whoever extends this: the queue is deliberately NOT asserted empty here.
    // The condition is still broken, the retry pass keeps meeting it, and `trackError`'s
    // per-worker bound (measured: it stops counting this code after the third raise)
    // means a later one can land in the queue after this drain. "The queue empties on a
    // successful drain" is asserted in the two tests where nothing is still failing.
  })

  test('two separate batches carry the same anonymous install id — once per request, never on an event', async ({
    openWatch,
    context,
    request,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const id = await installId(context)

    // Batch one: two planted events, plus whatever the capture itself raises.
    await seedAnalyticsQueue(context, seedPair())
    const first = await openWatch(FIXTURE)
    await captureAndSave(first)
    await ingestCount(request).toBeGreaterThan(0)

    // The batch holding the planted pair — NOT simply the first request. The worker
    // raises `extension_installed` at its first breath (EXP-02), which is queued before a
    // test can seed anything, so "the first batch" is no longer "the batch this test is
    // about". What is being checked is unchanged: that the pair left together, in one
    // request, in order.
    const sent = await analyticsRequests(request)
    const batchOne = sent.find((b) => (b.events ?? []).some(isSeeded)) ?? sent[0]
    // The body is the fixed public interface and nothing else — an extra top-level field
    // is a change to the wire, which has to be a decision rather than a slip.
    expect(Object.keys(batchOne).sort()).toEqual(['events', 'install_id'])
    expect(batchOne.install_id).toBe(id)
    expect(batchOne.install_id).toMatch(INSTALL_ID_RE)
    // BATCHING, which is what this test is for: both queued events left in ONE request,
    // in the order they were queued. Not "the batch had exactly two events" — a capture
    // now raises its own, and counting those is the events track's question.
    expect((batchOne.events ?? []).filter(isSeeded).map((e) => e.name)).toEqual([
      'session_started',
      'phrase_saved',
    ])

    // ONCE PER REQUEST: the id is attached at the batch, never copied onto each event.
    // An id per event is how a queue ends up carrying an identity it never needed. This
    // loop now runs over the REAL events too, which is the strongest thing in the file:
    // it is the wire, checked against a closed list of fields, on events nobody planted.
    for (const event of batchOne.events ?? []) {
      expect(
        Object.keys(event).filter((k) => !WIRE_FIELDS.includes(k)),
        `an unexpected field reached the wire on ${event.name}`,
      ).toEqual([])
      expect(event.name).toBeTruthy()
      expect(event.at).toBeTruthy()
      expect(event.props).not.toHaveProperty('install_id')
      expect(event.props).not.toHaveProperty('distinct_id')
      // AC-109's client half: the extension never labels its own environment.
      expect(event.props).not.toHaveProperty('environment')
    }

    // The per-event `uuid` the transport added is a DEDUP key, and the difference between
    // that and a second identity is worth pinning: every real event has its own, they are
    // all different, and none of them is the install id. A uuid that repeated across
    // events, or equalled the device's, would be an identity wearing another name.
    const real = (batchOne.events ?? []).filter((e) => !isSeeded(e))
    expect(real.length, 'the capture raised no events of its own — have the call sites regressed?').toBeGreaterThan(0)
    for (const event of real) expect(event.uuid).toMatch(INSTALL_ID_RE)
    expect(new Set(real.map((e) => e.uuid)).size).toBe(real.length)
    expect(real.map((e) => e.uuid)).not.toContain(id)

    // Batch two needs nothing planted at all now: a second capture on a second video
    // raises its own events, which is a truer second batch than a planted one was.
    await first.close()
    const second = await openWatch(FIXTURE, 'VIDEO_TWO')
    await captureAndSave(second)
    await ingestCount(request).toBeGreaterThan(1)

    const batches = await analyticsRequests(request)
    expect(batches.length).toBeGreaterThan(1)
    // The identity is the DEVICE's, not the batch's: every request, early or late, from
    // either page, carries the same id. An id minted per drain would pass every other
    // assertion in this file and make retention numbers meaningless.
    for (const batch of batches) expect(batch.install_id).toBe(id)
  })

  test('one native caption capture counts as ONE selection, even though the Save click re-fires the same mouseup', async ({
    openWatch,
    context,
    request,
  }) => {
    // The defect this guards is invisible on screen and only shows up months later as a
    // conversion rate nobody trusts. The native capture path leaves the browser's text
    // selection in place, so the document-level `mouseup` fires again on the very next
    // click — the click on **Save** — sees the same words still highlighted, and raises a
    // second `phrase_selected` ~87 ms after the first with identical properties. Every
    // native capture that was then saved would count as two selections, and the
    // selected → saved funnel would report roughly HALF its real conversion.
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })

    const page = await openWatch(FIXTURE)
    await dragCaptionOnce(page)
    await page.getByRole('dialog', { name: 'Saved phrase' }).getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => savedCardCount(context), { timeout: 10_000 }).toBe(1)

    // The duplicate lands ~87 ms after the first, so a count taken immediately would pass
    // with the defect fully present. Wait well past that window before counting.
    await page.waitForTimeout(2000)
    const first = await distinctSelections(context, request)

    expect(
      first.map((e) => e.props),
      'one capture must count once — the funnel this event exists for is the whole point',
    ).toHaveLength(1)
    expect(first[0].props.source).toBe('native')
    expect(first[0].props.word_count).toBe(CAPTION.split(' ').length)

    // The counter proves itself, in the same page, rather than being taken on trust: a
    // count of one is only evidence if two is reachable at all. Moving the clock makes the
    // next identical drag a genuinely NEW selection — the same words, a different moment —
    // which is precisely the case the de-duplication must NOT swallow. So this half is two
    // assertions in one: the detector is not blind, and the guard does not over-reach into
    // "the learner looked at the same line twice and we only counted it once".
    await page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement).currentTime = 42))
    await dragCaptionOnce(page)
    await page.waitForTimeout(2000)
    expect(
      (await distinctSelections(context, request)).length,
      'a real second selection of the same line was swallowed — the guard reaches too far',
    ).toBe(2)
  })

  test('the install id is not an account fact: signing out leaves it exactly where it was', async ({
    openWatch,
    context,
  }) => {
    // AC-103's trap, and DD-32 names it: `performSignOut` clears the session, the card
    // cache, the profile cache and the outbox, and the day somebody adds "and the
    // analytics items" to that list is the day the id stops being an install id.
    await seedSignedIn(context, { pro: false })
    await seedCards(context, [makeCard(1, { phrase_text: 'cached phrase' })])
    const before = await installId(context)

    const page = await openWatch(PANEL_FIXTURE)
    await page.locator('say-again-ui').waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'Cards' }).click()
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()

    // The sign-out really happened — the card cache is gone (DD-09) …
    await expect.poll(() => savedCardCount(context), { timeout: 10_000 }).toBe(0)
    // … and the id is untouched, because signing out is a statement about an account and
    // this was never one.
    expect(await readInstallId(context)).toBe(before)

    // Nor does it ride to the cloud on the settings record, which is the other way an
    // anonymous id quietly becomes an account fact.
    const stored = await storageGetAll(context)
    expect(JSON.stringify(stored.settings ?? {})).not.toContain(before)
  })

  test('the client cannot label its own events: `environment` is whatever the server is configured with', async ({
    request,
  }) => {
    // This one talks to the endpoint directly, with no extension in the picture, because
    // the claim is about a caller we do not control — a forged or stale client posting
    // its own label at a public, unauthenticated route (AC-109).
    const forged = {
      install_id: '11111111-1111-4111-8111-111111111111',
      environment: 'prod',
      events: [{ name: 'session_started', props: { surface: 'watch', environment: 'prod' }, at: new Date().toISOString() }],
    }

    expect(await postAnalyticsBatch(request, forged)).toBe(204)
    const stamped = await forwardedAnalytics(request)
    expect(stamped).toHaveLength(1)
    expect(stamped[0].props.environment).toBe('dev')

    // And the value tracks the SERVER's configuration, not the body: the same forged
    // request against a differently configured backend is stored differently.
    await configureBackend(request, { analytics: { mode: 'ok', environment: 'prod' } })
    expect(await postAnalyticsBatch(request, { ...forged, environment: 'dev' })).toBe(204)
    const after = await forwardedAnalytics(request)
    expect(after[after.length - 1].props.environment).toBe('prod')
  })

  test('with analytics unconfigured on the backend, nothing on screen changes and the client cannot tell', async ({
    openWatch,
    context,
    request,
  }) => {
    // AC-105. This is the state the store build is in until a key is set, and the state a
    // developer running the stack without one is in for as long as they like.
    await configureBackend(request, { analytics: { mode: 'unconfigured' } })
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedAnalyticsQueue(context, seedPair())

    const noise: string[] = []
    const page = await openWatch(FIXTURE)
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') noise.push(m.text())
    })

    await captureAndSave(page)

    // The product is exactly itself: the phrase saved, the translation arrived, no
    // notice of any kind about analytics.
    await expect.poll(() => savedCardCount(context), { timeout: 10_000 }).toBe(1)
    await expect(page.getByText(`[en] ${CAPTION}`)).toBeVisible()
    await expect(page.getByText('Server problem')).toHaveCount(0)
    await expect(page.getByText('Offline', { exact: true })).toHaveCount(0)

    await ingestCount(request).toBeGreaterThan(0)
    // Nothing reached the vendor …
    expect(await forwardedAnalytics(request)).toEqual([])
    // … and yet the client behaved as if it had: the batch is DROPPED, not retried into a
    // hole. The queued events are gone from disk, and the ingest count then stops moving.
    // A client that could tell the unconfigured case apart would sit in a retry loop
    // forever on a build with no key, which is most of them. (Counted this way rather
    // than "exactly one request" because a capture raises its own events now, and how
    // many drains carry them is not what this test is about.)
    await expect
      .poll(async () => (await readAnalyticsQueue(context)).filter(isSeeded).length, { timeout: 15_000 })
      .toBe(0)
    const settled = (await backendState(request)).counts.analyticsIngest
    await page.waitForTimeout(3000)
    expect((await backendState(request)).counts.analyticsIngest).toBe(settled)

    expect(noise.filter((t) => /analytic/i.test(t))).toEqual([])
  })

  test('while the analytics endpoint is down a save still saves, and the events wait rather than disappear', async ({
    openWatch,
    context,
    request,
  }) => {
    // AC-106 + AC-107 together, because they are the same moment from two sides: the
    // person must not notice, and the events must not be the price of that.
    await configureBackend(request, { analytics: { mode: 'unavailable' } })
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await seedAnalyticsQueue(context, seedPair())

    const page = await openWatch(FIXTURE)
    await captureAndSave(page)

    // The save is untouched by the outage — including its on-screen confirmation.
    await expect.poll(() => savedCardCount(context), { timeout: 10_000 }).toBe(1)
    await expect(page.getByText('Saved!')).toBeVisible({ timeout: 5000 })

    // The drain really did try and really did fail …
    await ingestCount(request).toBeGreaterThan(0)
    expect(await forwardedAnalytics(request)).toEqual([])
    // … and both queued events are still on disk, in the order they went in. A transport
    // that treated a 503 as "sent" would pass every other test in this file and lose
    // every event of every outage. (The capture's own events are on disk too; whether
    // they are is the events track's business, not the transport's.)
    expect((await readAnalyticsQueue(context)).filter(isSeeded).map((e) => e.name)).toEqual([
      'session_started',
      'phrase_saved',
    ])

    // The backend comes back, and the next wake carries them out.
    await configureBackend(request, { analytics: { mode: 'ok' } })
    await page.close()
    const second = await openWatch(FIXTURE, 'VIDEO_TWO')
    await captureAndSave(second)

    // The set, not the list, and that is a deliberate weakening with a reason attached:
    // when the recovery drain and the queue's own retry alarm overlap, the SAME batch is
    // sent and accepted twice (observed 2026-08-02 — two successful forwards of two
    // seeded events). Whether that is acceptable is a question about the drain, not
    // about this test, and it is raised as a finding rather than pinned by an assertion
    // that would pass or fail on timing. What this test is for is the criterion nobody
    // disputes: after an outage, no event was lost.
    await expect
      .poll(
        async () => [...new Set((await forwardedAnalytics(request)).filter(isSeeded).map((e) => e.name))].sort(),
        { timeout: 60_000, intervals: [1000] },
      )
      .toEqual(['phrase_saved', 'session_started'])
    await expect
      .poll(async () => (await readAnalyticsQueue(context)).filter(isSeeded).length, { timeout: 15_000 })
      .toBe(0)
  })

  test('no new browser permission: the built manifest asks for exactly what it asked for before', async () => {
    // AC-104, and the reason the whole transport goes through our own backend. A new
    // `host_permissions` entry on a published item makes Chrome DISABLE the extension for
    // every existing install until each user re-accepts it — so this cheap read of the
    // built manifest is the acceptance test DD-32 names for its own central decision.
    //
    // The two lists are written out rather than diffed against a build of `main`, because
    // there is no second build here to diff against. They are the values in
    // `wxt.config.ts` as of the last commit that touched it, `a3fcb1f` (the DD-31 toolbar
    // batch) — i.e. before this batch existed. `--mode e2e` only swaps the backend origin
    // in for the production one; the SHAPE of the list is what this pins.
    //
    // 2026-08-06 (batch/fresh-install): `scripting` joins the list. It is NOT a loosening of
    // AC-104 — that criterion is about the permission WARNING a new entry raises, and Chrome
    // attaches none to `scripting`, so no installed copy is disabled pending re-acceptance. It
    // is also not a host: the tab query and the injection both run against the
    // `*://*.youtube.com/*` grant already below, which is why THAT list is unchanged and is the
    // half of this test that actually guards DD-32's decision. Added because on install and on
    // update the worker has to reach the YouTube tabs the user already had open (DD-34, AC-111);
    // without it that tab holds none of our code until it is reloaded.
    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf8'))
    expect(manifest.permissions.slice().sort()).toEqual([
      'alarms',
      'identity',
      'scripting',
      'storage',
    ])
    expect(manifest.host_permissions.slice().sort()).toEqual([
      '*://*.youtube.com/*',
      // Derived from the launcher rather than spelled out: the origin is COMPILED into the
      // build from this worktree's own port (dd.md DD-37), so a literal `:3100` here would
      // be true only in the primary worktree and would fail every linked one.
      `${BACKEND_ORIGIN}/*`,
    ])
    // Belt and braces on the one host that would have been added by the shape this design
    // rejected — a vendor origin, in any form.
    expect(JSON.stringify(manifest)).not.toContain('posthog')
  })
})

test.describe('the goodbye page on uninstall (AC-108)', () => {
  // The page is served by the harness from the BACKEND's own bytes (see the loader in
  // fake-backend/server.mjs) — the HTML, the stylesheet, the script and the CSP value are
  // lifted out of `packages/backend/src/http/routes/goodbye.ts` rather than re-written
  // here, so these assertions are about the real page and not about a look-alike. What
  // they do NOT cover is the real route attaching those headers, or Chrome actually
  // opening this URL on an uninstall — see COVERAGE.md and DW-90.
  //
  // **The id is in the FRAGMENT** (`#id=…`, not `?id=…`), which is not a formatting
  // choice: a fragment is never sent to the server, so the id reaches us only in the body
  // of `POST /a/uninstall`, and only if the person chooses to answer. Somebody who opens
  // this page and closes the tab is never known to us at all. That is checkable rather
  // than promised, and the third test below is what checks it.
  const goodbyeUrl = (id: string) => `${BACKEND_ORIGIN}/goodbye.html#id=${encodeURIComponent(id)}`

  /**
   * Open the page and insist on a 200 before anything reads the DOM. The harness serves
   * the backend's real bytes by slicing them out of its source, and a slice that came
   * back wrong answers 500 with the reason (see `verify()` in the fake backend) — so
   * without this a broken extraction shows up as "heading not found", which points at
   * the wrong file. It cost a whole e2e run once already.
   */
  async function openGoodbye(context: BrowserContext, url: string): Promise<Page> {
    const page = await context.newPage()
    const res = await page.goto(url)
    expect(res?.status(), 'the goodbye page did not come back 200 — check the fake backend log').toBe(200)
    return page
  }

  test('it asks one question, offers a fixed set of answers, and gives nobody anywhere to type', async ({
    context,
  }) => {
    const id = await installId(context)
    const page = await openGoodbye(context, goodbyeUrl(id))

    await expect(page.getByRole('heading', { name: 'Sorry to see you go' })).toBeVisible()
    await expect(page.getByText('What made you remove SayAgain?')).toBeVisible()

    // A CLOSED set: every answer is a button, and there are no others.
    const answers = page.locator('button.answer')
    await expect(answers).toHaveCount(5)
    expect((await answers.allInnerTexts()).map((t) => t.trim())).toEqual([
      "I didn't use it enough",
      "It didn't work properly",
      'I found something better',
      'It was too expensive',
      'Something else',
    ])

    // The enforcement, not the courtesy: a page with nothing to type into is a route that
    // cannot receive prose, and therefore cannot receive a leak (AC-102 on this surface).
    await expect(page.locator('input, textarea, select, [contenteditable]')).toHaveCount(0)
    const text = (await page.locator('body').innerText()).toLowerCase()
    expect(text).not.toContain('email')
    expect(text).not.toContain('@')
    // Nor is the id itself put on screen for the person to wonder about.
    expect(text).not.toContain(id.toLowerCase())
  })

  test('one tap records the reason against the anonymous id and thanks the person', async ({
    context,
    request,
  }) => {
    const id = await installId(context)
    const page = await openGoodbye(context, goodbyeUrl(id))

    await page.locator('button.answer').first().click()

    // The thank-you is immediate and unconditional — this is the last screen we ever show
    // somebody, so it is never a spinner and never an error.
    await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    await expect(page.getByText('What made you remove SayAgain?')).toBeHidden()

    await expect.poll(async () => (await uninstallAnswers(request)).length, { timeout: 15_000 }).toBe(1)
    const [answer] = await uninstallAnswers(request)
    // The whole body: the anonymous id and one enum value. Nothing else has a way in.
    expect(Object.keys(answer).sort()).toEqual(['install_id', 'reason'])
    // The id got here in the BODY of the answer, having never been in a request line —
    // which is the whole point of putting it in the fragment (see the test below).
    expect(answer.install_id).toBe(id)
    expect(answer.reason).toBe('not_used_enough')
  })

  test('opening the page tells us nothing: the id is in the fragment, so only an answer sends it', async ({
    context,
    request,
  }) => {
    // The property the fragment buys, stated as a person would meet it. Somebody removes
    // SayAgain, reads the question, and closes the tab. Under `?id=` we would have their
    // install id anyway — in the request line, and therefore in the server's access logs,
    // a store with its own retention that no policy text describes. Under `#id=` we have
    // nothing at all, because a fragment never leaves the browser.
    const id = await installId(context)
    const page = await openGoodbye(context, goodbyeUrl(id))
    await expect(page.getByRole('heading', { name: 'Sorry to see you go' })).toBeVisible()
    // The page itself can read it — the id really is present, in the address bar.
    expect(page.url()).toContain(`#id=${id}`)

    // …and the server saw a bare path. Not "no `id=`" — no query string whatsoever, so a
    // future parameter cannot creep back in beside it unnoticed.
    const [line] = await goodbyeRequestLines(request)
    expect(line).toBe('/goodbye.html')
    expect(line).not.toContain(id)
    // Then they close the tab. Nothing was ever recorded against them.
    await page.close()
    expect(await uninstallAnswers(request)).toEqual([])

    // And the page still works for somebody who arrives with NO fragment at all — a
    // bookmark, a shared link, a browser that dropped it. It renders the question rather
    // than an error, offers the same five answers, and thanks them for tapping one …
    const bare = await openGoodbye(context, `${BACKEND_ORIGIN}/goodbye.html`)
    await expect(bare.getByRole('heading', { name: 'Sorry to see you go' })).toBeVisible()
    await expect(bare.locator('button.answer')).toHaveCount(5)
    await bare.locator('button.answer').first().click()
    await expect(bare.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    // … but records nothing, because an answer we cannot attach to an install is not an
    // answer, and sending it would be inventing a row about a person we cannot name.
    await bare.waitForTimeout(1000)
    expect(await uninstallAnswers(request)).toEqual([])
    expect(await goodbyeRequestLines(request)).toEqual(['/goodbye.html', '/goodbye.html'])
  })

  test('it lets nobody frame it — its own policy, not the review relay’s YouTube one', async ({ request }) => {
    // AC-108. The relay's header exists so `https://www.youtube.com` MAY frame it; this
    // page is one a person lands on directly, and inheriting the relay's header would
    // quietly make it framable by the one origin it has no business being inside.
    // A bare path: there is nothing to put in a query any more, and a fragment would
    // never reach the server to begin with.
    const res = await request.get(`${BACKEND_ORIGIN}/goodbye.html`)
    expect(res.status()).toBe(200)
    const csp = res.headers()['content-security-policy'] ?? ''

    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toContain('youtube.com')
    expect(csp).not.toContain('frame-src')
    // The two directives a page that takes an answer needs and the relay has no use for.
    expect(csp).toContain("form-action 'self'")
    expect(csp).toContain("connect-src 'self'")
    // The id is in our own URL; it must not be handed onward to wherever the person goes.
    expect(res.headers()['referrer-policy']).toBe('no-referrer')
  })
})
