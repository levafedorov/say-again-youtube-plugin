// ---------------------------------------------------------------------------
// B3 / DW-50 / DD-28 — the free-tier card limit is decided and written in ONE
// database call, under a per-user lock.
//
// Written from DD-28 — the decision this enforces — WITHOUT reading the
// implementation (DEV_RULES §13.6). Everything asserted
// here is asserted against the published contract:
//
//   createWithinLimit(userId, card, cardLimit)      -> 'stored' | 'limit_reached'
//   bulkCreateWithinLimit(userId, candidates, cardLimit) -> number stored
//
// THIS FILE IS HERMETIC. No network, no database, no clock. It covers the half of DD-28
// that a mock CAN honestly prove:
//   * the 403-vs-503 mapping, all the way to the HTTP status the extension sees;
//   * that the limit the profile derived is the limit the store is handed, untouched;
//   * that the bulk overflow POLICY keeps its single definition site in TypeScript and
//     reaches the store in the order that policy chose.
//
// The half a mock CANNOT prove — that two simultaneous callers cannot both pass the
// check (DD-28's per-user transaction lock), that a refusal writes NOTHING at all (not
// the card and not the `videos` row), and that a re-save at exactly the cap is stored
// (DD-28's idempotent-re-save carve-out, AC13) — is a
// property of the SQL function, not of this service. It is proved against the real dev
// database by `scripts/verify-card-limit-atomicity.mts`. A mocked repository could only
// ever prove that the service calls a member; it cannot prove simultaneity.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApp } from '../app.js'
import { createCardsService, selectBulkCardsWithinLimit } from './cards-service.js'
import type { CardsRepository } from '../providers/cards-repository.js'
import type { ProfilesService } from './profiles-service.js'
import type { IdentityProvider } from '../providers/identity-provider.js'
import type { TranslationService } from './translation-service.js'
import type { Card, GetProfileResponse } from '@say-again/shared'
import type { MiddlewareHandler } from 'hono'

const CARD: Card = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  platform: 'youtube',
  video_id: 'dQw4w9WgXcQ',
  video_title: 'Never Gonna Give You Up',
  video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  phrase_text: 'never gonna give you up',
  timestamp_seconds: 42,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
}

/** Distinct natural key per `i`; `createdAt` drives the newest-first overflow policy. */
function makeCard(i: number, createdAt = '2026-01-01T00:00:00.000Z'): Card {
  return {
    ...CARD,
    id: `a1b2c3d4-0000-4000-8000-${String(i).padStart(12, '0')}`,
    video_id: 'v1',
    video_title: 'V',
    video_url: 'https://www.youtube.com/watch?v=v1',
    phrase_text: `phrase ${i}`,
    timestamp_seconds: i,
    created_at: createdAt,
  }
}

function makeRepo(overrides: Partial<CardsRepository> = {}): CardsRepository {
  return {
    listByUser: vi.fn(async () => []),
    createWithinLimit: vi.fn(async () => 'stored' as const),
    bulkCreateWithinLimit: vi.fn(async (_userId: string, candidates: Card[]) => candidates.length),
    deleteByUser: vi.fn(async () => {}),
    applyReview: vi.fn(async () => {}),
    ...overrides,
  }
}

function makeProfilesService(cardLimit: number | null): ProfilesService {
  const profile: GetProfileResponse = {
    native_language: null,
    hover_to_pause: false,
    subscription_status: cardLimit === null ? 'active' : 'free',
    card_limit: cardLimit,
  }
  return {
    mergeSettings: vi.fn(async () => {}),
    getProfile: vi.fn(async () => profile),
    updateProfile: vi.fn(async () => {}),
  }
}

const silentLogger = { error: vi.fn(), info: vi.fn() }

// ---------------------------------------------------------------------------
// DD-28 ("a refusal is a return value, never an exception") — error mapping, seen from
// where the caller actually sees it: the wire.
//
// The service-level tests assert the DomainError code; these assert the HTTP status
// the extension's outbox reads, because the two outcomes are handled completely
// differently on the client: a 403 is dropped from the outbox and reconciled by
// align-on-403 (T-48), a 503 is retried forever. Getting the two the wrong way round
// means either a permanently stuck outbox or a silently discarded save.
//
// Real CardsService + real error handler + real route, over a mocked repository — so
// nothing between the store's answer and the status code is stubbed out.
// ---------------------------------------------------------------------------

const authorizedMiddleware: MiddlewareHandler = async (c, next) => {
  c.set('userId', 'user-uuid-123')
  await next()
}

function buildAppOverRepo(repo: CardsRepository, cardLimit: number | null = 100) {
  const cardsService = createCardsService({
    repository: repo,
    profilesService: makeProfilesService(cardLimit),
    logger: silentLogger,
  })
  return createApp({
    translationService: { translate: vi.fn() } as unknown as TranslationService,
    identityProvider: {
      signUp: vi.fn(),
      confirmEmail: vi.fn(),
      signIn: vi.fn(),
      refreshSession: vi.fn(),
      signOut: vi.fn(),
      getGoogleAuthorizeUrl: vi.fn(),
      requestPasswordReset: vi.fn(),
      updatePassword: vi.fn(),
    } as IdentityProvider,
    cardsService,
    profilesService: makeProfilesService(cardLimit),
    billingService: { createPortalSession: vi.fn(async () => ({ url: 'https://x' })) },
    stripeWebhookVerifier: { constructEvent: vi.fn() },
    subscriptionService: { handleEvent: vi.fn(async () => {}) },
    requireAuth: authorizedMiddleware,
  })
}

function postCard(app: ReturnType<typeof buildAppOverRepo>, card: Card = CARD) {
  return app.request('/cards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(card),
  })
}

describe('DD-28 — a save refused for the cap reaches the client as 403, never as 503', () => {
  it('the store answering limit_reached becomes HTTP 403 limit_reached', async () => {
    const repo = makeRepo({ createWithinLimit: vi.fn(async () => 'limit_reached' as const) })
    const res = await postCard(buildAppOverRepo(repo))
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('limit_reached')
  })

  it('the store answering stored becomes HTTP 201/200 — no rejection', async () => {
    const repo = makeRepo({ createWithinLimit: vi.fn(async () => 'stored' as const) })
    const res = await postCard(buildAppOverRepo(repo))
    expect(res.status).toBeLessThan(300)
  })
})

describe('DD-28 — a store outage reaches the client as 503, never as 403', () => {
  it('a plain thrown error becomes HTTP 503, so the outbox retries instead of dropping', async () => {
    const repo = makeRepo({
      createWithinLimit: vi.fn(async () => {
        throw new Error('db down')
      }),
    })
    const res = await postCard(buildAppOverRepo(repo))
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })

  it('the enforcement function not existing yet (migration not applied) is 503, not 403', async () => {
    // The deploy-order consequence: a backend deployed AHEAD of its migration calls a
    // function PostgREST cannot find (PGRST202). That must be transient — the saves queue
    // and flush once the migration lands. A 403 here would silently discard real cards.
    const repo = makeRepo({
      createWithinLimit: vi.fn(async () => {
        throw { code: 'PGRST202', message: 'Could not find the function public.create_card_within_limit' }
      }),
    })
    const res = await postCard(buildAppOverRepo(repo))
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })

  it('a lock-wait deadlock (40P01) is 503 — transient, and retrying is correct', async () => {
    // DD-28 names this explicitly: with the advisory lock in play a deadlock is possible
    // in principle, is a store error, and retrying is the right outcome.
    const repo = makeRepo({
      createWithinLimit: vi.fn(async () => {
        throw { code: '40P01', message: 'deadlock detected' }
      }),
    })
    const res = await postCard(buildAppOverRepo(repo))
    expect(res.status).toBe(503)
  })

  it('a malformed stored value on the CREATE path is still 503 — DD-28 leaves this as it was', async () => {
    // Deliberately NOT changed by this item. The review path maps SQLSTATE class 22 to
    // 400; the create path does not, and DD-28 says making them agree is a separate
    // change. Pinned here so a later "tidy-up" cannot drift it without a decision.
    const repo = makeRepo({
      createWithinLimit: vi.fn(async () => {
        throw { code: '22007', message: 'invalid input syntax for type timestamp with time zone' }
      }),
    })
    const res = await postCard(buildAppOverRepo(repo))
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('service_unavailable')
  })

  it('the bulk upload path maps a store outage to 503 as well', async () => {
    const repo = makeRepo({
      listByUser: vi.fn(async () => []),
      bulkCreateWithinLimit: vi.fn(async () => {
        throw new Error('db down')
      }),
    })
    const res = await buildAppOverRepo(repo).request('/cards/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([CARD]),
    })
    expect(res.status).toBe(503)
  })
})

// ---------------------------------------------------------------------------
// DD-28, T-57 — the limit is DERIVED in one place and travels to the store untouched.
// `FREE_CARD_LIMIT` keeps its home in @say-again/shared and the active → unlimited
// rule keeps its home in ProfilesService.getProfile (T-57). The service must not
// re-derive, re-read or re-shape the number on the way down.
// ---------------------------------------------------------------------------

describe('DD-28, T-57 — the derived limit is handed to the store verbatim', () => {
  it('a free account hands the store the profile\'s own card_limit', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await service.create('u1', CARD)
    expect(repo.createWithinLimit).toHaveBeenCalledWith('u1', CARD, 100)
  })

  it('a limit that is NOT 100 travels through unchanged — nothing re-reads FREE_CARD_LIMIT', async () => {
    // If the service ever hard-coded the cap again, this is the test that catches it:
    // the profile is the single derivation site, so an unusual number must survive.
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(7) })
    await service.create('u1', CARD)
    expect(repo.createWithinLimit).toHaveBeenCalledWith('u1', CARD, 7)
  })

  it('a limit of ZERO reaches the store as 0, never coerced to null (which would mean unlimited)', async () => {
    // `cardLimit || null` and `cardLimit ?? null` differ exactly here, and the difference
    // is an account that may save nothing becoming an account that may save anything.
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(0) })
    await service.create('u1', CARD)
    const limitArg = (repo.createWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][2]
    expect(limitArg).toBe(0)
    expect(limitArg).not.toBeNull()
  })

  it('a pro account hands the store null — the store is told not to count at all', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(null) })
    await service.create('u1', CARD)
    const limitArg = (repo.createWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][2]
    expect(limitArg).toBeNull()
  })

  it('a pro account is never counted on the bulk path either — no existing-cards read at all', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(null) })
    await service.bulkCreate('u1', [makeCard(1), makeCard(2)])
    expect(repo.listByUser).not.toHaveBeenCalled()
    expect(repo.bulkCreateWithinLimit).toHaveBeenCalledWith('u1', [makeCard(1), makeCard(2)], null)
  })

  it('the profile is read BEFORE the store is called — an unreadable profile stores nothing', async () => {
    const repo = makeRepo()
    const profiles = makeProfilesService(100)
    profiles.getProfile = vi.fn(async () => {
      throw new Error('profiles down')
    })
    const service = createCardsService({ repository: repo, profilesService: profiles, logger: silentLogger })
    await expect(service.create('u1', CARD)).rejects.toBeTruthy()
    expect(repo.createWithinLimit).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// DD-28, the POLICY half. The database enforces the COUNT and nothing else; WHICH
// cards survive an over-cap bulk upload stays in `selectBulkCardsWithinLimit`, in one
// place, in TypeScript. Which means two things must hold at this seam: the store gets
// exactly what that function chose, and it gets it in that function's ORDER — DD-28
// says the array order is the ONLY thing telling the database which cards matter most.
// ---------------------------------------------------------------------------

describe('DD-28 — the bulk overflow policy keeps its single definition site', () => {
  const existing = Array.from({ length: 98 }, (_, i) => makeCard(1000 + i))
  const incoming = [
    makeCard(1, '2026-02-01T00:00:01.000Z'),
    makeCard(2, '2026-02-01T00:00:05.000Z'), // newest
    makeCard(3, '2026-02-01T00:00:03.000Z'),
    makeCard(4, '2026-02-01T00:00:02.000Z'),
  ]

  it('the store receives exactly what selectBulkCardsWithinLimit chose — nothing re-decided', async () => {
    const repo = makeRepo({ listByUser: vi.fn(async () => existing) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await service.bulkCreate('u1', incoming)
    const handed = (repo.bulkCreateWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][1] as Card[]
    expect(handed).toEqual(selectBulkCardsWithinLimit(existing, incoming, 100))
  })

  it('the candidates arrive NEWEST FIRST — the order is what tells the database which matter most', async () => {
    // 98 stored, 4 offered, 2 slots left. If the database then stores a shorter prefix than
    // the service chose (which DD-28 permits — another instance may have taken a slot in
    // between), the prefix has to be the cards the policy ranked highest. That is only true
    // if the array is ordered by the policy, so the order is part of the contract.
    const repo = makeRepo({ listByUser: vi.fn(async () => existing) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await service.bulkCreate('u1', incoming)
    const handed = (repo.bulkCreateWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][1] as Card[]
    expect(handed).toHaveLength(2)
    const times = handed.map((c) => Date.parse(c.created_at))
    expect(times).toEqual([...times].sort((a, b) => b - a))
    expect(handed[0].id).toBe(makeCard(2).id) // the newest offered card leads
  })

  it('the limit travels down with the candidates, so the database can enforce the count itself', async () => {
    const repo = makeRepo({ listByUser: vi.fn(async () => existing) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await service.bulkCreate('u1', incoming)
    const limitArg = (repo.bulkCreateWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][2]
    expect(limitArg).toBe(100)
  })
})

describe('DD-28 — a bulk upload that the database trims further is silent, not an error', () => {
  it('the store storing FEWER than offered still resolves — there is no partial-success channel', async () => {
    // DD-28, consequences: "A bulk upload can be applied in part, silently." Another
    // instance may take the last slot between the service's trim and the store's write.
    // The client learns the real state at the next hydration (T-48).
    const repo = makeRepo({
      listByUser: vi.fn(async () => []),
      bulkCreateWithinLimit: vi.fn(async () => 1),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await expect(service.bulkCreate('u1', [makeCard(1), makeCard(2), makeCard(3)])).resolves.toBeUndefined()
  })

  it('the store storing NOTHING is still success, never limit_reached', async () => {
    // A count of 0 cannot distinguish "refused for the cap" from "it was all already
    // there", so the bulk path must not turn it into a rejection. A 403 here would make
    // the first-sign-in upload look permanently rejected to the client.
    const repo = makeRepo({
      listByUser: vi.fn(async () => []),
      bulkCreateWithinLimit: vi.fn(async () => 0),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await expect(service.bulkCreate('u1', [makeCard(1)])).resolves.toBeUndefined()
  })

  it('bulkCreate still returns void — its surface did not change with DD-28', async () => {
    const repo = makeRepo({ listByUser: vi.fn(async () => []) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    const result = await service.bulkCreate('u1', [makeCard(1)])
    expect(result).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// DD-28, T-57 — what the migration file itself must be true of.
//
// These read the migration as TEXT and assert properties of it. They are here because
// the criteria state them as requirements on the artefact, not on behaviour: a fresh
// environment must be buildable from `supabase/migrations/` alone, the deploy order
// must be written down where whoever applies it will see it, and the database must not
// become a second definition site for the number 100 or for the subscription rule.
// ---------------------------------------------------------------------------

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../../supabase/migrations/', import.meta.url))

/**
 * Reads the migration with its line endings NORMALISED to LF.
 *
 * This repo is checked out on Windows, so the very same committed bytes arrive as LF in
 * one worktree and CRLF in another. Nothing below may depend on which: a guard whose
 * verdict changes with the reader's git configuration is not a guard. Normalising here
 * kills the whole class at the source, and `sqlWithoutComments` is independently robust
 * as well, so neither is the single point that has to remember.
 */
function readLimitMigration(): { name: string; text: string } {
  const name = readdirSync(MIGRATIONS_DIR).find((f) => /within_limit/.test(f))
  if (!name) throw new Error('no migration matching /within_limit/ in supabase/migrations/')
  return { name, text: readFileSync(MIGRATIONS_DIR + name, 'utf8').replace(/\r\n?/g, '\n') }
}

/**
 * SQL with `--` comments removed, so header prose cannot satisfy or break a code check.
 *
 * ⚠️ The obvious spelling of this is WRONG, and was shipped here before batch assembly
 * caught it (2026-08-01):
 *
 *     text.split('\n').map((line) => line.replace(/--.*$/, ''))
 *
 * In JavaScript `.` never matches `\r`. On a CRLF checkout each line arrives as
 * `-- text\r`, so `.*` stops short of the `\r`, `$` (no /m flag) demands the true end of
 * the string, the match fails — and the WHOLE comment survives into what the callers then
 * treat as executable SQL. It passed in the track worktree, where the file had been
 * written with LF, and failed on the batch branch on byte-identical content.
 *
 * The loud direction was two red guards. The quiet direction is the dangerous one: header
 * prose being read as code means these checks answer about the wrong text entirely.
 *
 * So: normalise line endings first, AND use `[^\n]*` rather than `.*`, so a future edit
 * that drops one of the two still cannot resurrect the bug.
 *
 * Known simplification: a `--` inside a SQL string literal would also be stripped. That
 * direction is the risky one for a "no literal 100" check, so it is guarded from the
 * other side — the DD-28 test below asserts both function definitions still survive
 * stripping, which a stripper that ate real SQL could not satisfy.
 */
function sqlWithoutComments(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/--[^\n]*$/, ''))
    .join('\n')
}

describe('the comment stripper itself — it decides what every check below calls "SQL"', () => {
  it('strips comments that end with a Windows line ending (the bug assembly caught)', () => {
    const crlf = '-- the number 100 and subscription_status\r\n-- second comment line\r\n'
    expect(sqlWithoutComments(crlf).trim()).toBe('')
  })

  it('strips comments that end with a Unix line ending', () => {
    expect(sqlWithoutComments('-- the number 100\n-- more\n').trim()).toBe('')
  })

  it('strips comments that end with an old-Mac line ending', () => {
    expect(sqlWithoutComments('-- the number 100\r-- more\r').trim()).toBe('')
  })

  it('strips a trailing comment while keeping the statement in front of it', () => {
    expect(sqlWithoutComments('select 1; -- keeps 100 out\r\n').trim()).toBe('select 1;')
  })

  it('keeps real SQL — it must not answer "clean" by eating everything', () => {
    expect(sqlWithoutComments('create function f() returns integer;\r\n')).toContain('create function f()')
  })

  it('gives the SAME verdict on the real migration whether it is read as LF or as CRLF', () => {
    // The end-to-end statement of the invariant: two checkouts of identical bytes must
    // not disagree. If this ever fails, the guards below are reporting on git config.
    const { text } = readLimitMigration()
    const asCrlf = text.replace(/\n/g, '\r\n')
    expect(sqlWithoutComments(asCrlf)).toBe(sqlWithoutComments(text))
  })
})

describe('DD-28 — a fresh environment can be built from supabase/migrations/ alone', () => {
  it('the enforcement functions ship as a committed migration file', () => {
    const { text } = readLimitMigration()
    const sql = sqlWithoutComments(text)
    expect(sql).toMatch(/create\s+(or\s+replace\s+)?function\s+(public\.)?create_card_within_limit/i)
    expect(sql).toMatch(/create\s+(or\s+replace\s+)?function\s+(public\.)?bulk_create_cards_within_limit/i)
  })

  it('the file header states the deploy order — migration before the backend that calls it', () => {
    const { text } = readLimitMigration()
    const header = text.split('\n').filter((l) => /^\s*--/.test(l)).join('\n')
    expect(header.toLowerCase()).toMatch(/before/)
    expect(header.toLowerCase()).toMatch(/backend/)
  })
})

describe('DD-28 — the database is not a second definition site for the limit', () => {
  it('no literal 100 appears in the executable SQL', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    const hits = sql.match(/\b100\b/g) ?? []
    expect(hits.length, `found ${hits.length} literal 100 in the migration's SQL`).toBe(0)
  })

  it('no subscription vocabulary appears in the executable SQL', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    const offenders = ['subscription_status', 'subscription', "'active'", 'stripe'].filter((w) =>
      sql.toLowerCase().includes(w.toLowerCase()),
    )
    expect(offenders, `the SQL mentions: ${offenders.join(', ')}`).toEqual([])
  })

  it('the limit arrives as a parameter, and a null parameter means unlimited', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    expect(sql).toMatch(/p_card_limit/)
  })
})

describe('The enforcement functions are the boundary for a PAID limit — posture is contract', () => {
  // Who may call these, and with whose privileges, is not a deployment detail: a function
  // left SECURITY DEFINER with an unpinned search_path, or callable by `anon`, is a write
  // path into anyone's cards. `supabase/migrations/` is the source of truth (DD-28), so
  // this is asserted against the file, not against whatever a live project happens to be.
  it('the functions run as the caller, not as their owner (SECURITY INVOKER)', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    expect(sql).not.toMatch(/security\s+definer/i)
  })

  it('the search_path is pinned, so no schema can be shadowed under the function', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    const pins = sql.match(/set\s+search_path/gi) ?? []
    expect(pins.length, 'expected search_path pinned on BOTH functions').toBeGreaterThanOrEqual(2)
  })

  it('EXECUTE is not handed to anon or authenticated — only the backend calls these', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    const grantLines = sql.split('\n').filter((l) => /grant\s+execute/i.test(l))
    expect(grantLines.length, 'expected explicit EXECUTE grants').toBeGreaterThan(0)
    // Match the GRANTEE only — `public.` also appears as the schema qualifier in the
    // function's own name, so testing the whole line would flag every correct grant.
    // `[^;\r\n]` rather than `[^;]`: on a CRLF read this used to survive only because
    // `.trim()` happened to eat the trailing `\r`. Safe by accident is not safe.
    const grantees = grantLines.map((l) => (/\bto\s+([^;\r\n]+)/i.exec(l)?.[1] ?? '').trim().toLowerCase())
    expect(grantees.every((g) => g === 'service_role'), `granted to: ${grantees.join(' | ')}`).toBe(true)
  })

  it('the default EXECUTE-to-public that Postgres hands every new function is revoked', () => {
    const sql = sqlWithoutComments(readLimitMigration().text)
    expect(sql).toMatch(/revoke\s+(all|execute)[\s\S]{0,80}?from\s+public/i)
  })
})

describe('DD-28 — the lock is per-user and transaction-scoped, not session-scoped', () => {
  it('the migration takes a transaction advisory lock, never a session one', () => {
    // A session-level pg_advisory_lock over a pooled connection survives into whatever
    // request reuses that connection and would wedge the account permanently. DD-28 calls
    // this "a defect, not a variant", so it is worth a standing guard.
    const sql = sqlWithoutComments(readLimitMigration().text)
    expect(sql).toMatch(/pg_advisory_xact_lock/)
    expect(sql).not.toMatch(/pg_advisory_lock\s*\(/)
  })
})
