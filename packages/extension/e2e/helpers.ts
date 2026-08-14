import { expect, type APIRequestContext, type BrowserContext, type Page, type Worker } from '@playwright/test'

// The fake backend (see fake-backend/server.mjs) — the DEDICATED e2e origin the
// e2e build is built to call (never the dev backend's :3000, so the two stacks never
// collide). The PORT belongs to the worktree, not to this file (dd.md DD-37): the
// launcher `e2e/run.mjs` decides it, builds the extension against it and passes it
// down. Playwright's config refuses to start without that variable, so by the time any
// helper here runs it is set.
const FAKE_BACKEND = process.env.SAYAGAIN_E2E_BACKEND_URL

/** Restore the fake backend to its default responses (call before each test). */
export async function resetBackend(request: APIRequestContext): Promise<void> {
  await request.post(`${FAKE_BACKEND}/__test/reset`)
}

/** Script the fake backend's next responses, e.g. { translate: { mode: 'unavailable' } }. */
export async function configureBackend(request: APIRequestContext, patch: unknown): Promise<void> {
  await request.post(`${FAKE_BACKEND}/__test/config`, { data: patch })
}

/** Read the fake backend's counters + received payloads + resulting cloud card ids. */
export async function backendState(
  request: APIRequestContext,
): Promise<{
  counts: Record<string, number>
  received: {
    cards: unknown[]
    bulk: unknown[]
    profilePatch: unknown[]
    reviews?: unknown[]
    analytics?: AnalyticsRequestBody[]
    analyticsForwarded?: ForwardedAnalyticsEvent[]
    uninstall?: Array<Record<string, unknown>>
    goodbyeRequests?: string[]
    /** Server-clock arrival time (ms) of every `GET /cards`, in order. */
    cardsGetAt?: number[]
    /** Server-clock time (ms) of every `POST /__test/release-cards`, in order. */
    cardsGetReleasedAt?: number[]
  }
  cardIds: string[]
  cards?: Array<Record<string, unknown>>
  /** How many `GET /cards` the backend is holding open right now (`cardsGet.mode: 'hold'`). */
  cardsGetHeld?: number
}> {
  const res = await request.get(`${FAKE_BACKEND}/__test/state`)
  return res.json()
}

/** The size contract the fake backend enforces on request bodies (DD-41), read from the
 *  server rather than copied into the spec — and read rather than IMPORTED because
 *  `@say-again/shared` is ESM-only while Playwright loads specs through CommonJS, so a
 *  direct import fails the whole file at load time. The fake gets these from `shared`'s
 *  single definition site, so a cap that moves moves every assertion with it. */
export async function backendLimits(request: APIRequestContext): Promise<{
  /** What every route that has NOT opted out accepts (the real backend's `app.ts`). */
  globalMaxBodyBytes: number
  /** What `POST /cards/bulk` accepts — its own, larger bound. */
  maxBulkBodyBytes: number
  /** What the CLIENT promised never to exceed in one request; the fake holds it to that. */
  bulkChunkBudgetBytes: number
  /** How many cards one bulk request may carry, whatever they weigh. */
  maxBulkCards: number
}> {
  return (await request.get(`${FAKE_BACKEND}/__test/limits`)).json()
}

/**
 * Let go of every `GET /cards` the fake backend is holding open, and put the route back to
 * answering normally. Returns how many were released and the SERVER's clock reading at the
 * instant it let go — the reference point for "how long until the next fetch arrived",
 * which has to come from the same clock as `received.cardsGetAt` to mean anything.
 *
 * Pair with `configureBackend(request, { cardsGet: { mode: 'hold' } })`. Together they are
 * the only way a spec can stage a user action INSIDE a sync pass's network round trip —
 * see `hydration-chase.spec.ts`.
 */
export async function releaseHeldCards(
  request: APIRequestContext,
): Promise<{ released: number; at: number }> {
  const res = await request.post(`${FAKE_BACKEND}/__test/release-cards`)
  return res.json()
}

// ── Anonymous analytics (DD-32) ──────────────────────────────────────────────
// Shapes kept local to the harness for the same reason SeedCard is: the e2e side
// never imports app code, so a change to the wire contract has to be a decision
// rather than something the tests silently follow.

/** One queued event, exactly as it sits in `local:analyticsQueue` and on the wire. */
export interface AnalyticsEventRecord {
  name: string
  props: Record<string, unknown>
  /** Client clock (ISO), so an event queued before an eviction lands at the right time. */
  at: string
  /**
   * The event's own id, minted where it was raised — a DEDUP key, not an identity, and
   * the thing that lets a spec count "how many distinct raises" without double-counting a
   * drain that has a copy in flight and a copy still on disk. Optional here because a
   * PLANTED event (`seedAnalyticsQueue`) has no reason to carry one.
   */
  uuid?: string
}

/** One `POST /a/e` body: the install id ONCE, and the batch of events. */
export interface AnalyticsRequestBody {
  install_id?: unknown
  events?: AnalyticsEventRecord[]
  [key: string]: unknown
}

/** What a configured backend would hand the vendor: the event plus the SERVER's stamp. */
export interface ForwardedAnalyticsEvent {
  name?: string
  props: Record<string, unknown>
  at?: string
  distinct_id?: unknown
}

/** Every `POST /a/e` body the extension has sent, verbatim and in order. */
export async function analyticsRequests(request: APIRequestContext): Promise<AnalyticsRequestBody[]> {
  return (await backendState(request)).received.analytics ?? []
}

/** Every event a CONFIGURED backend forwarded on, with its own `environment` stamped. */
export async function forwardedAnalytics(request: APIRequestContext): Promise<ForwardedAnalyticsEvent[]> {
  return (await backendState(request)).received.analyticsForwarded ?? []
}

/** Every `POST /a/uninstall` body the goodbye page has sent, verbatim. */
export async function uninstallAnswers(request: APIRequestContext): Promise<Array<Record<string, unknown>>> {
  return (await backendState(request)).received.uninstall ?? []
}

/**
 * The REQUEST LINE of every `GET /goodbye.html` — path and query, exactly as the browser
 * sent it. The install id lives in the URL **fragment**, and a fragment never leaves the
 * browser, so this list is the only place that claim is observable: it must never contain
 * an id, no matter what the address bar says (DD-32, AC-108).
 */
export async function goodbyeRequestLines(request: APIRequestContext): Promise<string[]> {
  return (await backendState(request)).received.goodbyeRequests ?? []
}

/**
 * The durable queue, read straight off disk (`local:analyticsQueue` — its own bare,
 * UNVERSIONED array item, so there is no `$` companion to keep in step, DD-32).
 * Reading it is how a spec proves an event was persisted BEFORE anything was sent,
 * which is the whole of AC-106, and how it proves an outage kept events rather than
 * losing them.
 */
export async function readAnalyticsQueue(context: BrowserContext): Promise<AnalyticsEventRecord[]> {
  const all = await storageGetAll(context)
  return (all.analyticsQueue as AnalyticsEventRecord[] | undefined) ?? []
}

/**
 * Put events into the queue directly — the harness's stand-in for a call site.
 *
 * The eleven events of the batch's second item are not built yet, so there is nothing
 * on screen a person could press to raise (say) a `session_started`. Rather than
 * pretend, the specs that are about the TRANSPORT (batching, the install id, an
 * outage) seed the queue and drive the drain; the specs that are about the LOOP use
 * the transport's own single call site (`trackError`) and never seed at all.
 */
export async function seedAnalyticsQueue(
  context: BrowserContext,
  events: AnalyticsEventRecord[],
): Promise<void> {
  await storageSet(context, { analyticsQueue: events })
}

/** Build one queue-shaped event with an allowlisted property set. */
export function makeAnalyticsEvent(
  name = 'session_started',
  props: Record<string, unknown> = { surface: 'watch', days_since_install: 0 },
): AnalyticsEventRecord {
  return { name, props, at: new Date().toISOString() }
}

/**
 * The anonymous install id as stored (`local:installId`, a bare unversioned scalar).
 * `undefined` means it has not been minted yet — it is minted lazily on first read,
 * and the worker's own start-up is the first reader, so a spec polls rather than
 * assuming it is already there.
 */
export async function readInstallId(context: BrowserContext): Promise<string | undefined> {
  const all = await storageGetAll(context)
  return all.installId as string | undefined
}

/** The install id is "a v4 UUID and nothing else" — the batch's public interface. */
export const INSTALL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST a body straight at the ingest route, with no extension involved. For the two
 * cases that are about what the ENDPOINT does with a body rather than about what the
 * extension sends. Returns the status code.
 */
export async function postAnalyticsBatch(request: APIRequestContext, body: unknown): Promise<number> {
  const res = await request.post(`${FAKE_BACKEND}/a/e`, { data: body })
  return res.status()
}

/**
 * The fake backend's own origin. The goodbye page is a real page served from it — the
 * browser opens it on uninstall — so a spec has to navigate a genuine tab there, which
 * means the origin has to leave this module.
 */
export const BACKEND_ORIGIN = FAKE_BACKEND

// The extension's background service worker — our handle for reading/seeding
// chrome.storage.local from tests (it has the extension's chrome.* APIs).
export async function serviceWorker(context: BrowserContext): Promise<Worker> {
  let [sw] = context.serviceWorkers()
  if (!sw) sw = await context.waitForEvent('serviceworker')
  return sw
}

/** Read the whole chrome.storage.local (all keys) via the service worker. */
export async function storageGetAll(context: BrowserContext): Promise<Record<string, unknown>> {
  const sw = await serviceWorker(context)
  return sw.evaluate(() => chrome.storage.local.get(null)) as Promise<Record<string, unknown>>
}

/** Set keys in chrome.storage.local via the service worker (seeding fixtures). */
export async function storageSet(context: BrowserContext, items: Record<string, unknown>): Promise<void> {
  const sw = await serviceWorker(context)
  await sw.evaluate((data) => chrome.storage.local.set(data), items)
}

/** Clear all extension storage — a clean slate between seeded scenarios. */
export async function storageClear(context: BrowserContext): Promise<void> {
  const sw = await serviceWorker(context)
  await sw.evaluate(() => chrome.storage.local.clear())
}

// Select the WHOLE caption line via a real mouse drag (no readiness wait).
//
// A drag (not a triple-click) is used deliberately: a native triple-click in
// headless sometimes registers as a double-click and selects a single word, so
// the card would show e.g. "general" instead of the full line. A drag selects a
// character range by geometry, edge-to-edge, so it grabs the whole text. We poll
// until the page selection equals the caption's full text (re-dragging if a run
// under-selected), which also confirms App.vue's mouseup listener is wired.
//
// Used directly by the no-language first-run tests (Story 6.3), where the selection
// opens the language WINDOW instead of the capture popup — so those wait for the
// window, not the popup. Most tests want selectCaption below (drag + popup wait).
export async function dragSelectCaption(page: Page): Promise<void> {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
  const segment = page.locator('.ytp-caption-segment')
  const expected = ((await segment.textContent()) ?? '').trim()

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
      { timeout: 10_000, intervals: [150, 300, 500, 800] },
    )
    .toBe(expected)
}

// Select the caption line and wait for the redesign capture popup (Story 5.4). Wait for the
// popup dialog itself (present in EVERY state — including line-level captions, where Play
// again / Loop are hidden and only Save is offered, and the card limit). Requires a native
// language to be set (else the first no-language selection opens the first-run language
// window instead of the popup — Story 6.3).
export async function selectCaption(page: Page): Promise<void> {
  await dragSelectCaption(page)
  await page.getByRole('dialog', { name: 'Saved phrase' }).waitFor()
}

// A StoredCard shaped exactly like src/lib/storage/card.ts. Kept local to the
// harness so seeding never imports app code (the extension is a black box here).
export interface SeedCard {
  id: string
  phrase_text: string
  platform: 'youtube'
  video_id: string
  video_title: string
  video_url: string
  timestamp_seconds: number
  created_at: string
  translation: string | null
  translation_status: 'pending' | 'done'
  translation_lang: string | null
  // Epic 12 (DD-24): SRS state lives on the card. Seeds must carry it, because the
  // seeded value metadata below claims v2 — see seedCards.
  srs_due_at: string
  srs_interval_days: number
  srs_ease: number
  srs_reps: number
  srs_reviewed_at: string | null
  /** Spoken end of the phrase; null means "fall back to the shared span" (T-66). */
  phrase_end_seconds: number | null
}

// Build one valid card. `i` drives a unique id + an ascending created_at, so a
// higher i is "newer" (matches the store's newest-first sort).
//
// THE ID IS A REAL UUID, and it has to be — this cost one spec an afternoon before anyone
// noticed. The id used to be `seed-0001`, which is harmless in LOCAL storage (nothing
// validates what is already on disk) but fatal in the fake CLOUD: the shared `CardSchema`
// checks `id` with `z.uuid()`, `listCards` validates EVERY item of `GET /cards` against it,
// and ONE failure fails the whole list — so the sync pass skips hydration altogether and
// says so only in a `console.warn` inside the service worker. Any spec whose claim rests on
// that hydrate then passes while proving nothing. Minting a valid uuid here is what keeps
// that trap out of every future spec; a spec writing its own id must do the same.
// The form is `00000000-0000-4000-8000-000000000001` and up — the tail is just `i`, so it
// still reads at a glance in a failure message.
// And note that "LOCAL only" stops being an excuse the moment a spec is signed in: every
// worker start runs the sign-in merge before the first sync pass, and the merge bulk-uploads
// `local:cards`, so a made-up id seeded locally is in the fake cloud seconds later and
// poisons every hydration in that test. See the note in README.md.
export function makeCard(i: number, overrides: Partial<SeedCard> = {}): SeedCard {
  const created = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    phrase_text: `seeded phrase ${i}`,
    platform: 'youtube',
    video_id: 'SMOKE_TEST',
    video_title: 'Seeded Video',
    video_url: 'https://www.youtube.com/watch?v=SMOKE_TEST',
    timestamp_seconds: i,
    created_at: created,
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
    // Due at its own save moment — what buildCard does in production (SRS §4.17).
    // A spec that wants a card NOT due overrides srs_due_at with a future ISO time.
    srs_due_at: created,
    srs_interval_days: 0,
    srs_ease: 2.5,
    srs_reps: 0,
    srs_reviewed_at: null,
    phrase_end_seconds: null,
    ...overrides,
  }
}

/**
 * N cards all due `minutesAgo` in the past — the shape a review spec wants.
 * Ascending `created_at` keeps the oldest-due-first queue order predictable.
 */
export function makeDueCards(n: number, minutesAgo = 60, overrides: Partial<SeedCard> = {}): SeedCard[] {
  const base = Date.now() - minutesAgo * 60_000
  return Array.from({ length: n }, (_, i) =>
    makeCard(i + 1, { srs_due_at: new Date(base + i * 1000).toISOString(), ...overrides }),
  )
}

/** Seed N generated cards. */
export function makeCards(n: number, overrides: Partial<SeedCard> = {}): SeedCard[] {
  return Array.from({ length: n }, (_, i) => makeCard(i + 1, overrides))
}

// ── a card the SIZE a real one is (DW-147 / DD-41) ───────────────────────────
// `makeCard` above is deliberately tiny — `seeded phrase 3`, a two-word title — because
// almost every spec here is about behaviour and wants the smallest thing that is a card.
// That tininess is exactly how DW-147 hid: a hundred of those fit in a couple of
// kilobytes, so no spec ever built a payload big enough for a body cap to notice, and the
// 60-card merge test passed for months against a request the real service refused with a
// 400 — after which the sign-in hydrate deleted the user's local cards.
//
// So the "realistic" in the acceptance is pinned HERE, as a fixture, rather than asserted
// in a sentence: a genuine YouTube title, a phrase the length a caption line actually is,
// and a translation. The translation is Cyrillic on purpose. Bytes are the unit the caps
// are written in, and a Russian caption is roughly TWO bytes per character on the wire —
// so a fixture in ASCII alone would quietly understate a real payload by a third and the
// harness would be back to proving nothing. `jsonByteLength` below is how a spec keeps
// this honest without hard-coding a number that drifts when the prose is edited.
const REALISTIC_TITLES = [
  'How Cinematographers Light a Night Scene — Shot Breakdown',
  'The Physics of Skipping Stones (and Why It Fails at Angle 20°)',
  'I Spent Three Months Learning to Restore This 1962 Espresso Machine',
]
const REALISTIC_PHRASES = [
  'and if you look closely at the way the light bends around the edge of the lens here, you can see why this shot took eleven takes',
  'the whole point is that the stone never really touches the water twice in the same way, which is what makes the angle matter so much',
  'so the brass had corroded right through in two places, and honestly at that point most people would have thrown the whole boiler away',
]
const REALISTIC_TRANSLATIONS = [
  'и если внимательно посмотреть, как свет огибает край объектива, станет понятно, почему этот кадр снимали одиннадцать раз',
  'весь смысл в том, что камень никогда не касается воды дважды одинаково, и именно поэтому угол так важен',
  'латунь проржавела насквозь в двух местах, и, честно говоря, большинство людей на этом месте просто выбросили бы котёл',
]
const REALISTIC_VIDEO_IDS = ['dQw4w9WgXcQ', 'aqz-KE-bpKQ', 'jNQXAC9IVRw']

/**
 * One card at the size a real one is (~700–900 bytes on the wire). Same id/ordering
 * contract as `makeCard` — `i` drives a unique uuid, a unique `timestamp_seconds` and an
 * ascending `created_at`, so a higher `i` is newer and no two cards collide on the
 * server's dedup key `(platform, video_id, timestamp_seconds, phrase_text)`.
 */
export function makeRealisticCard(i: number, overrides: Partial<SeedCard> = {}): SeedCard {
  const pick = <T>(list: T[]): T => list[i % list.length] as T
  const videoId = pick(REALISTIC_VIDEO_IDS)
  return makeCard(i, {
    phrase_text: `${pick(REALISTIC_PHRASES)} (${i})`,
    video_id: videoId,
    video_title: pick(REALISTIC_TITLES),
    video_url: `https://www.youtube.com/watch?v=${videoId}&t=${i * 37}s`,
    translation: pick(REALISTIC_TRANSLATIONS),
    translation_status: 'done',
    translation_lang: 'ru',
    ...overrides,
  })
}

/** N realistic cards, oldest first (`i` ascending) — the shape a real local deck has. */
export function makeRealisticCards(n: number, overrides: Partial<SeedCard> = {}): SeedCard[] {
  return Array.from({ length: n }, (_, i) => makeRealisticCard(i + 1, overrides))
}

/**
 * How many BYTES a value occupies as JSON — the unit every cap in DD-41 is written in,
 * and deliberately not `JSON.stringify(x).length`, which counts UTF-16 units and would
 * report a Cyrillic translation at half its wire size.
 */
export function jsonByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

/**
 * The accounts whose card upload is known to be outstanding — `local:upload-pending-user-ids`
 * (DD-41), a bare unversioned list like `merged-user-ids` beside it. Non-empty means the
 * merge's bulk upload did not finish, and `runSyncPass` must therefore refuse to hydrate;
 * it is the one durable trace a failed upload leaves, so it is how a spec proves the guard
 * is ARMED rather than inferring it from something not having happened.
 */
export async function readUploadPendingUserIds(context: BrowserContext): Promise<string[]> {
  const all = await storageGetAll(context)
  return (all['upload-pending-user-ids'] as string[]) ?? []
}

// Seed local:cards BEFORE opening the watch page, so the content script hydrates
// from them on mount. Writes both the value (`cards`) and WXT's version metadata
// (`cards$`) so getValue() doesn't attempt a migration.
//
// The version MUST track CARDS_SCHEMA_VERSION (v2 since Epic 12). Leaving it at v1
// would make every seeded spec run the v1 -> v2 migration on first read, quietly
// rewriting the very data the spec just set up.
export async function seedCards(context: BrowserContext, cards: SeedCard[]): Promise<void> {
  await storageSet(context, { cards, cards$: { v: 3 } })
}

/** Read the persisted cards array (or [] if unset). */
export async function readCards(context: BrowserContext): Promise<SeedCard[]> {
  const all = await storageGetAll(context)
  return (all.cards as SeedCard[]) ?? []
}

// Seed a signed-in session directly into storage so tests don't have to drive the
// real auth flow. Writes `auth-session` (drives signedIn/email) + `profile-cache`
// (drives isPro / settings). NOTE: for a pro user, also point the fake backend's
// GET /profile at an active profile — the worker re-fetches it on mount and the
// cache is overwritten by that response. See configureBackend({ profile: … }).
export async function seedSignedIn(
  context: BrowserContext,
  opts: { pro?: boolean; userId?: string; email?: string; nativeLanguage?: string | null; hoverToPause?: boolean } = {},
): Promise<void> {
  const pro = opts.pro ?? false
  const session = {
    accessToken: 'seed-access-token',
    refreshToken: 'seed-refresh-token',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    user: { id: opts.userId ?? 'user-1', email: opts.email ?? 'test@example.com' },
  }
  const profile = {
    native_language: opts.nativeLanguage ?? null,
    hover_to_pause: opts.hoverToPause ?? false,
    subscription_status: pro ? 'active' : 'free',
    card_limit: pro ? null : 100,
  }
  await storageSet(context, {
    'auth-session': session, // no version metadata on this item
    'profile-cache': profile,
    'profile-cache$': { v: 1 },
  })
}

// ── local:ui (the persisted UI state) ────────────────────────────────────────
// Shape of the CURRENT (v6) record. Kept local to the harness for the same reason
// SeedCard is: seeding never imports app code.
export interface SeedUiState {
  sidebar_open: boolean
  current_video_only: boolean
  first_capture_hint_done: boolean
  first_run_language_prompted: boolean
  /** ONE shared open state for the cards deck, both surfaces (DD-30). */
  deck_open: boolean
}

// Seed local:ui at the CURRENT schema version, so the record is taken as-is and no
// migration rewrites the fixture the spec just set up. The version MUST track
// UI_STATE_SCHEMA_VERSION (v6 since DD-30) — exactly the trap seedCards documents.
//
// The defaults put a RETURNING user on screen (`first_capture_hint_done` and
// `first_run_language_prompted` already true), so the coach pill and the first-run
// language window never sit on top of what the spec is actually looking at.
export async function seedUiState(context: BrowserContext, over: Partial<SeedUiState> = {}): Promise<void> {
  await storageSet(context, {
    ui: {
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      deck_open: false,
      ...over,
    } satisfies SeedUiState,
    ui$: { v: 6 },
  })
}

// Seed a PRE-UPGRADE (v5) record — the shape an installed extension carries before
// DD-30 — and leave the version metadata at 5 so the real WXT migration chain runs
// on the first read. This is the only place in the harness that deliberately seeds a
// stale version; do NOT "fix it forward", the staleness is the point (DD-30).
export async function seedLegacyUiStateV5(
  context: BrowserContext,
  over: Partial<{
    sidebar_open: boolean
    current_video_only: boolean
    first_capture_hint_done: boolean
    first_run_language_prompted: boolean
    cards_panel_open: boolean
    dashboard_open: boolean
  }> = {},
): Promise<void> {
  await storageSet(context, {
    ui: {
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      cards_panel_open: false,
      dashboard_open: false,
      ...over,
    },
    ui$: { v: 5 },
  })
}

/** Read the persisted local:ui record (or undefined if nothing is stored yet). */
export async function readUiState(context: BrowserContext): Promise<Record<string, unknown> | undefined> {
  const all = await storageGetAll(context)
  return all.ui as Record<string, unknown> | undefined
}

/** Read local:ui's WXT version metadata (`ui$`) — proof a migration ran to completion. */
export async function readUiStateVersion(context: BrowserContext): Promise<number | undefined> {
  const all = await storageGetAll(context)
  return (all.ui$ as { v?: number } | undefined)?.v
}

// Seed local:settings. Setting a native_language matters for capture tests:
// without one, the first-run language prompt opens with a full-viewport backdrop
// (z-index 2) that sits over the phrase card (z-index 1) and intercepts the Save
// click. A returning user who already picked a language never sees that prompt.
export async function seedSettings(
  context: BrowserContext,
  settings: { hover_to_pause: boolean; native_language: string | null },
): Promise<void> {
  // settings$ must be v2 (SETTINGS_SCHEMA_VERSION) — seeding v1 makes WXT run the
  // v2 migration on read, which resets native_language to null.
  await storageSet(context, { settings, settings$: { v: 2 } })
}

// ── The toolbar on/off switch (DD-31) ────────────────────────────────────────
// `local:extensionEnabled` is a BARE boolean under the raw key `extensionEnabled`,
// with NO `$` version companion — the item is deliberately unversioned (a single
// boolean has no shape that can change, DD-31), so unlike seedCards / seedUiState /
// seedSettings there is no metadata to keep in step and no migration to trip over.
//
// This is also how a spec "presses" the toolbar button, and that substitution is
// deliberate rather than convenient. Playwright cannot click real browser chrome, and
// `chrome.action.onClicked.dispatch` is an INTERNAL test binding rather than the
// extension API — a spec built on it could keep passing long after a real click had
// stopped reaching the handler. So the harness drives the one thing the click is
// specified to do (flip the flag) and owns everything downstream of it; the one-line
// binding between the physical click and `toggleEnabled` is a declared manual gate
// (DW-84), not something to paper over here.
export async function seedExtensionEnabled(context: BrowserContext, enabled: boolean): Promise<void> {
  await storageSet(context, { extensionEnabled: enabled })
}

/**
 * Read the raw flag back. `undefined` means nothing has ever written it — which is the
 * state a fresh install is in, and the only state in which "on by default" is really
 * being tested (a spec that seeds `true` proves the seed works, not the default).
 */
export async function readExtensionEnabled(context: BrowserContext): Promise<boolean | undefined> {
  const all = await storageGetAll(context)
  return all.extensionEnabled as boolean | undefined
}

/**
 * Read the toolbar indicator back out of the browser. `chrome.action.getBadgeText` and
 * `chrome.action.getTitle` are REAL extension APIs callable from the service worker, so
 * the badge/tooltip state is machine-checkable even though its pixels are not. Called
 * with `{}` (no tabId) on purpose: the switch is one state for the whole profile, so the
 * GLOBAL indicator is what must move — a per-tab badge would read empty here.
 */
export async function readActionState(context: BrowserContext): Promise<{ badge: string; title: string }> {
  const sw = await serviceWorker(context)
  return sw.evaluate(async () => ({
    badge: await chrome.action.getBadgeText({}),
    title: await chrome.action.getTitle({}),
  }))
}

// ── In-page (SPA) navigation ──────────────────────────────────────────────────
// Since Story 11.1 the extension routes navigation on YouTube's own
// `yt-navigate-finish` event (DD-22), which makes SPA navigation drivable from a
// test for the first time: change the URL, then announce it the way YouTube does.
//
// Both steps run in the page's MAIN world via page.evaluate. The content script
// listens from the isolated world — DOM events cross that boundary, which is the
// whole reason the listener can live there (and why Firefox keeps working).
//
// The fixtures are hand-written snapshots with no <ytd-app>, so we dispatch on
// `document`; the real event is dispatched on <ytd-app> with bubbles + composed
// and reaches the same capture-phase window listener either way. Nothing about
// the page's DOM changes — this simulates YouTube's router, not its rendering.

/** Drive a full in-page navigation: change the URL AND announce it (the healthy path). */
export async function simulateYtNavigate(page: Page, url: string): Promise<void> {
  await page.evaluate((next) => {
    history.pushState(null, '', next)
    document.dispatchEvent(new CustomEvent('yt-navigate-finish', { bubbles: true, composed: true }))
  }, url)
}

/**
 * Change the URL WITHOUT announcing it — what a YouTube that no longer fires
 * `yt-navigate-finish` would look like. The extension must still route this,
 * through the URL watchdog, within poll (≤1 s) + NATIVE_NAV_GRACE_MS (2 s).
 * Also what YouTube's same-video hydration churn looks like (it fires no event).
 */
export async function simulateUrlChangeOnly(page: Page, url: string): Promise<void> {
  await page.evaluate((next) => history.pushState(null, '', next), url)
}

/** Generous ceiling for asserting that the watchdog eventually routed (1 s poll + 2 s grace). */
export const WATCHDOG_ROUTE_TIMEOUT_MS = 8000

/**
 * A fixed wait after which a watchdog-routed navigation would already have happened
 * (1 s poll + 2 s grace + margin). Use it to prove a NON-event: that a URL change the
 * extension is meant to ignore did not rebuild anything, even once the watchdog saw it.
 */
export const WATCHDOG_ELAPSED_MS = 3800
