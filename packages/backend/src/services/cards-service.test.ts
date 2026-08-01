import { describe, it, expect, vi } from 'vitest'
import { createCardsService, selectBulkCardsWithinLimit } from './cards-service.js'
import type { CardsRepository } from '../providers/cards-repository.js'
import type { ProfilesService } from './profiles-service.js'
import { serviceUnavailable } from './errors.js'
import type { Card, GetProfileResponse } from '@say-again/shared'

const MOCK_CARD: Card = {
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

// Distinct card factory for the bulk-limit tests: each `i` gives a unique natural key
// (timestamp + phrase). `createdAt` drives the newest-first overflow selection.
function makeCard(i: number, createdAt = '2026-01-01T00:00:00.000Z'): Card {
  return {
    id: `a1b2c3d4-0000-4000-8000-${String(i).padStart(12, '0')}`,
    platform: 'youtube',
    video_id: 'v1',
    video_title: 'V',
    video_url: 'https://www.youtube.com/watch?v=v1',
    phrase_text: `phrase ${i}`,
    timestamp_seconds: i,
    created_at: createdAt,
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
  }
}

function makeRepo(overrides: Partial<CardsRepository> = {}): CardsRepository {
  return {
    listByUser: vi.fn(async () => [MOCK_CARD]),
    // DD-28: the limit decision moved INTO these two members (into the database, under a
    // per-user lock). The default is the under-limit answer — 'stored', and "every offered
    // card was written" — so the tests that are not about the cap read as they did before.
    createWithinLimit: vi.fn(async () => 'stored' as const),
    bulkCreateWithinLimit: vi.fn(async (_userId: string, candidates: Card[]) => candidates.length),
    deleteByUser: vi.fn(async () => {}),
    applyReview: vi.fn(async () => {}),
    ...overrides,
  }
}

// Stub ProfilesService for the limit backstop (Story 4.2). `card_limit` drives the
// enforcement: 100 = free/anon (capped), null = active/pro (unlimited). Only
// getProfile is exercised here; the rest are inert vi.fn stubs.
function makeProfilesService(cardLimit: number | null = 100): ProfilesService {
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

describe('CardsService.list', () => {
  it('delegates to repository.listByUser with userId (AC7/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    const result = await service.list('user-123')
    expect(repo.listByUser).toHaveBeenCalledWith('user-123')
    expect(result).toEqual([MOCK_CARD])
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      listByUser: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn(), info: vi.fn() } })
    await expect(service.list('user-123')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.create', () => {
  it('delegates to repository.createWithinLimit with userId, card and the derived limit (AC2/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await service.create('user-123', MOCK_CARD)
    expect(repo.createWithinLimit).toHaveBeenCalledWith('user-123', MOCK_CARD, 100)
  })

  it('idempotent-success path (no throw from repo) does not become 503 (AC2)', async () => {
    // When the store answers 'stored' (including an idempotent re-insert), service does NOT throw.
    const repo = makeRepo({ createWithinLimit: vi.fn(async () => 'stored' as const) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      createWithinLimit: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn(), info: vi.fn() } })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

// Since DD-28 the cap is decided INSIDE the database call, so at this seam the cases below
// are driven by what createWithinLimit ANSWERS rather than by a count the service read
// itself. "No insert on a refusal" is now a property of the SQL function (a refusal returns
// before writing anything), not of this service — the migration and the e2e/integration
// coverage own that half; what this service still owns is the 403-vs-503 mapping and passing
// the derived limit down untouched.
describe('CardsService.create — limit backstop (Story 4.2, AC5/AC13)', () => {
  it('free user at the 100-card limit → limit_reached (403) (AC5)', async () => {
    const repo = makeRepo({ createWithinLimit: vi.fn(async () => 'limit_reached' as const) })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(100),
      logger: { error: vi.fn(), info: vi.fn() },
    })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'limit_reached',
    })
    // The limit the profile derived is what reached the store — nothing re-hardcoded here.
    expect(repo.createWithinLimit).toHaveBeenCalledWith('user-123', MOCK_CARD, 100)
  })

  it('pro user (card_limit null) past 100 → inserted, no limit check (AC5/AC9)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(null) })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
    expect(repo.createWithinLimit).toHaveBeenCalledWith('user-123', MOCK_CARD, null)
    // A null limit is what tells the store not to count at all — pro is never counted.
    const call = (repo.createWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(call[2]).toBeNull()
  })

  it('a "stored" answer at exactly the cap is passed through — the service adds no refusal of its own', async () => {
    // ⚠️ READ THE NAME, NOT THE OLD ONE. This test used to be called "free user at exactly
    // 100 RE-SAVING an already-stored card → NOT 403 (idempotent, AC13)", and since DD-28
    // it can no longer deliver that. What it actually proves is narrower: that when the
    // store answers 'stored' the service does NOT invent a rejection on top of it just
    // because the profile's limit is 100. That is worth keeping — a service that second-
    // guessed the store's answer would break the carve-out from above — but on its own it
    // is the same shape as the "under-limit free user" test four lines below.
    //
    // The REAL carve-out (AC-B3.3: an account at exactly the cap re-saving a card it
    // already owns is stored, not refused) is a property of the SQL function, invisible at
    // this seam because the mock is the one choosing the answer. It is proved against the
    // real database by the scenario "At exactly the cap, re-saving a card the account
    // already owns must still be stored" in
    // packages/backend/scripts/verify-card-limit-atomicity.mts.
    // Break the carve-out in SQL and THIS test stays green; that one goes red.
    const repo = makeRepo({ createWithinLimit: vi.fn(async () => 'stored' as const) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
    expect(repo.createWithinLimit).toHaveBeenCalledWith('user-123', MOCK_CARD, 100)
  })

  it('under-limit free user → inserted (AC1)', async () => {
    const repo = makeRepo({ createWithinLimit: vi.fn(async () => 'stored' as const) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
    expect(repo.createWithinLimit).toHaveBeenCalled()
  })

  it('a failing enforcement call maps to serviceUnavailable (503), not a limit rejection', async () => {
    const repo = makeRepo({
      createWithinLimit: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(100),
      logger: { error: vi.fn(), info: vi.fn() },
    })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('a profile-read DomainError propagates unchanged (not re-wrapped to 503)', async () => {
    const repo = makeRepo()
    const profilesService = makeProfilesService(100)
    profilesService.getProfile = vi.fn(async () => { throw serviceUnavailable() })
    const service = createCardsService({ repository: repo, profilesService, logger: { error: vi.fn(), info: vi.fn() } })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
    expect(repo.createWithinLimit).not.toHaveBeenCalled()
  })
})

describe('CardsService.bulkCreate', () => {
  it('pro account (card_limit null): delegates the whole payload, no limit query (AC2/AC7)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(null) })
    await service.bulkCreate('user-123', [MOCK_CARD])
    expect(repo.bulkCreateWithinLimit).toHaveBeenCalledWith('user-123', [MOCK_CARD], null)
    // Unlimited → the existing-cards probe is never issued.
    expect(repo.listByUser).not.toHaveBeenCalled()
  })

  it('empty array does not throw (no-op success)', async () => {
    const repo = makeRepo({ listByUser: vi.fn(async () => []) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await expect(service.bulkCreate('user-123', [])).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC8)', async () => {
    const repo = makeRepo({
      listByUser: vi.fn(async () => []),
      bulkCreateWithinLimit: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn(), info: vi.fn() } })
    await expect(service.bulkCreate('user-123', [MOCK_CARD])).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.bulkCreate — free/anon limit backstop (2026-07-22)', () => {
  it('free account: existing cloud cards + incoming are trimmed to the cap, keeping the newest (no overshoot)', async () => {
    // 50 already in the cloud, 100 distinct incoming → only 50 free slots remain, so
    // exactly 50 incoming are stored → final cloud count = 100, never over.
    const existing = Array.from({ length: 50 }, (_, i) => makeCard(1000 + i))
    // Distinct, strictly-increasing created_at so "newest" is unambiguously higher i.
    const incoming = Array.from({ length: 100 }, (_, i) =>
      makeCard(
        i,
        `2026-02-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
      ),
    )
    const repo = makeRepo({ listByUser: vi.fn(async () => existing) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })

    await service.bulkCreate('user-123', incoming)

    const stored = (repo.bulkCreateWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][1] as Card[]
    expect(stored).toHaveLength(50)
    // The 50 free slots go to the newest incoming = i=50..99; i=0..49 are dropped.
    const storedIds = new Set(stored.map((c) => c.id))
    expect(storedIds.has(makeCard(99).id)).toBe(true) // newest kept
    expect(storedIds.has(makeCard(50).id)).toBe(true) // boundary kept
    expect(storedIds.has(makeCard(49).id)).toBe(false) // just past the cap, dropped
    expect(storedIds.has(makeCard(0).id)).toBe(false) // oldest dropped
  })

  it('account already at the cap: nothing is inserted (empty bulk)', async () => {
    const existing = Array.from({ length: 100 }, (_, i) => makeCard(1000 + i))
    const repo = makeRepo({ listByUser: vi.fn(async () => existing) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })

    await service.bulkCreate('user-123', [makeCard(1), makeCard(2)])

    expect(repo.bulkCreateWithinLimit).toHaveBeenCalledWith('user-123', [], 100)
  })

  it('incoming cards already stored (same natural key) do not consume free slots', async () => {
    // Existing has 99 cards; one incoming duplicates an existing card, one is new. Only
    // the genuinely-new card is inserted (the duplicate is a no-op, not a slot spend).
    const existing = Array.from({ length: 99 }, (_, i) => makeCard(i))
    const duplicate = makeCard(0) // same natural key as an existing card
    const fresh = makeCard(500)
    const repo = makeRepo({ listByUser: vi.fn(async () => existing) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })

    await service.bulkCreate('user-123', [duplicate, fresh])

    const stored = (repo.bulkCreateWithinLimit as ReturnType<typeof vi.fn>).mock.calls[0][1] as Card[]
    expect(stored).toEqual([fresh])
  })

  it('a failing existing-cards precheck maps to serviceUnavailable (503), not a partial upload', async () => {
    const repo = makeRepo({
      listByUser: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(100),
      logger: { error: vi.fn(), info: vi.fn() },
    })
    await expect(service.bulkCreate('user-123', [makeCard(1)])).rejects.toMatchObject({
      code: 'service_unavailable',
    })
    expect(repo.bulkCreateWithinLimit).not.toHaveBeenCalled()
  })
})

describe('selectBulkCardsWithinLimit (pure)', () => {
  it('returns [] when the account is already at or over the limit', () => {
    const existing = Array.from({ length: 100 }, (_, i) => makeCard(i))
    expect(selectBulkCardsWithinLimit(existing, [makeCard(500)], 100)).toEqual([])
  })

  it('fills only the remaining slots with the newest incoming', () => {
    const existing = [makeCard(1), makeCard(2)] // 2 used, 1 slot left at limit 3
    const incoming = [
      makeCard(10, '2026-01-01T00:00:00.000Z'),
      makeCard(11, '2026-03-01T00:00:00.000Z'), // newest
      makeCard(12, '2026-02-01T00:00:00.000Z'),
    ]
    const result = selectBulkCardsWithinLimit(existing, incoming, 3)
    expect(result).toEqual([makeCard(11, '2026-03-01T00:00:00.000Z')])
  })

  it('drops incoming duplicates of existing cards and intra-payload duplicates', () => {
    const existing = [makeCard(1)]
    const incoming = [makeCard(1), makeCard(2), makeCard(2)] // dup-of-existing + intra-dup
    const result = selectBulkCardsWithinLimit(existing, incoming, 100)
    expect(result).toEqual([makeCard(2)])
  })
})

describe('CardsService.delete', () => {
  it('delegates to repository.deleteByUser with userId and id (AC3/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await service.delete('user-123', 'card-id-abc')
    expect(repo.deleteByUser).toHaveBeenCalledWith('user-123', 'card-id-abc')
  })

  it('idempotent-success on absent row (no throw from repo) does not become 503 (AC3)', async () => {
    const repo = makeRepo({ deleteByUser: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await expect(service.delete('user-123', 'nonexistent-id')).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      deleteByUser: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn(), info: vi.fn() } })
    await expect(service.delete('user-123', 'card-id-abc')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

// ---------------------------------------------------------------------------
// Epic 12 (DD-26, FR40): review() — rating an existing card is not a save.
// ---------------------------------------------------------------------------

const REVIEW_STATE = {
  srs_due_at: '2026-08-01T00:00:00.000Z',
  srs_interval_days: 4,
  srs_ease: 2.5,
  srs_reps: 1,
  srs_reviewed_at: '2026-07-25T12:00:00.000Z',
}

describe('CardsService.review (Epic 12)', () => {
  it('records the rating for the calling user', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await service.review('user-1', 'card-1', REVIEW_STATE)
    expect(repo.applyReview).toHaveBeenCalledWith('user-1', 'card-1', REVIEW_STATE)
  })

  it('never runs the card-limit precheck — a full free account can still review', async () => {
    const profiles = makeProfilesService(100)
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: profiles })
    await expect(service.review('user-1', 'card-1', REVIEW_STATE)).resolves.toBeUndefined()
    // Since DD-28 there is no count to skip — the limit machinery is the profile read plus
    // the enforcing store call, and rating engages neither.
    expect(profiles.getProfile).not.toHaveBeenCalled()
    expect(repo.createWithinLimit).not.toHaveBeenCalled()
  })

  it('maps a store failure to service_unavailable', async () => {
    const repo = makeRepo({
      applyReview: vi.fn(async () => {
        throw new Error('pg down')
      }),
    })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(),
      logger: { error: vi.fn(), info: vi.fn() },
    })
    await expect(service.review('user-1', 'card-1', REVIEW_STATE)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('treats "no such card" as success — a deleted card must not wedge the outbox', async () => {
    // The repository's conditional UPDATE simply affects zero rows; it does not throw.
    const repo = makeRepo({ applyReview: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await expect(service.review('user-1', 'missing', REVIEW_STATE)).resolves.toBeUndefined()
  })

  it('treats a LOST last-write-wins comparison as success too (older rating, zero rows)', async () => {
    // An older rating matches no row for exactly the same reason a deleted card does —
    // the database predicate excludes it. Both are resolved outcomes, not failures, so
    // the operation leaves the client's outbox instead of being retried forever.
    const repo = makeRepo({ applyReview: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    const olderRating = { ...REVIEW_STATE, srs_reviewed_at: '2020-01-01T00:00:00.000Z' }
    await expect(service.review('user-1', 'card-1', olderRating)).resolves.toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// review(): a value the store cannot accept is the CLIENT's error (400), never a
// retryable outage (503). Reported in review 2026-07-26: the extension retries a 503
// forever, and runSyncPass only hydrates once the outbox is FULLY drained — so one
// permanently-failing rating used to stall that account's entire down-sync silently.
// The codes below are real Postgres SQLSTATEs; PostgREST passes them through verbatim.
// ---------------------------------------------------------------------------

describe('CardsService.review — unstorable values are 400, outages are 503', () => {
  function reviewingService(thrown: unknown) {
    const repo = makeRepo({
      applyReview: vi.fn(async () => {
        throw thrown
      }),
    })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(),
      logger: { error: vi.fn(), info: vi.fn() },
    })
    return { repo, service }
  }

  it('an unreadable rating timestamp → validation_failed (400), not a retry-forever 503', async () => {
    // 22007 = invalid_datetime_format. The shared schema validates that the field is a
    // string; it cannot validate that Postgres can read it as an instant.
    const { service } = reviewingService({
      code: '22007',
      message: 'invalid input syntax for type timestamp with time zone: "yesterday-ish"',
    })
    await expect(
      service.review('user-1', 'card-1', { ...REVIEW_STATE, srs_reviewed_at: 'yesterday-ish' }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  it('an unreadable due date → validation_failed (400) as well', async () => {
    const { service } = reviewingService({ code: '22007', message: 'invalid input syntax' })
    await expect(
      service.review('user-1', 'card-1', { ...REVIEW_STATE, srs_due_at: 'not-a-date' }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  it('a repetition count outside the column range → validation_failed (400)', async () => {
    // 22003 = numeric_value_out_of_range (srs_reps is a plain integer column).
    const { service } = reviewingService({ code: '22003', message: 'integer out of range' })
    await expect(
      service.review('user-1', 'card-1', { ...REVIEW_STATE, srs_reps: 1e18 }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  it('a card id that is not a uuid → validation_failed (400)', async () => {
    // 22P02 = invalid_text_representation. The id comes from the URL, which no body
    // schema ever sees.
    const { service } = reviewingService({
      code: '22P02',
      message: 'invalid input syntax for type uuid: "../../etc"',
    })
    await expect(service.review('user-1', '../../etc', REVIEW_STATE)).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })

  it('a genuine store outage still maps to service_unavailable (503) so the client retries', async () => {
    // 08006 = connection_failure: transient, and retrying IS the right behaviour here.
    const { service } = reviewingService({ code: '08006', message: 'connection failure' })
    await expect(service.review('user-1', 'card-1', REVIEW_STATE)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('an error with no SQLSTATE at all stays a 503 (unknown = assume transient)', async () => {
    const { service } = reviewingService(new Error('socket hang up'))
    await expect(service.review('user-1', 'card-1', REVIEW_STATE)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('a missing database function (migration 009 not yet applied) stays a 503 — it self-heals', async () => {
    // PGRST202 is PostgREST's "function not found in the schema cache". Retrying is
    // correct: once the migration lands, the queued ratings flush on the next pass.
    const { service } = reviewingService({
      code: 'PGRST202',
      message: 'Could not find the function public.apply_card_review',
    })
    await expect(service.review('user-1', 'card-1', REVIEW_STATE)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})
