import { describe, it, expect, vi } from 'vitest'
import { createCardsService } from './cards-service.js'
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

function makeRepo(overrides: Partial<CardsRepository> = {}): CardsRepository {
  return {
    listByUser: vi.fn(async () => [MOCK_CARD]),
    create: vi.fn(async () => {}),
    bulkCreate: vi.fn(async () => {}),
    deleteByUser: vi.fn(async () => {}),
    // Story 4.2 backstop deps: default to a well-under-limit repo (0 stored, card
    // not present) so the pre-4.2 tests below exercise the create path unchanged.
    countByUser: vi.fn(async () => 0),
    existsForUser: vi.fn(async () => false),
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
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn() } })
    await expect(service.list('user-123')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.create', () => {
  it('delegates to repository.create with userId and card (AC2/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await service.create('user-123', MOCK_CARD)
    expect(repo.create).toHaveBeenCalledWith('user-123', MOCK_CARD)
  })

  it('idempotent-success path (no throw from repo) does not become 503 (AC2)', async () => {
    // When repo.create resolves normally (idempotent re-insert), service does NOT throw.
    const repo = makeRepo({ create: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      create: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn() } })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.create — limit backstop (Story 4.2, AC5/AC13)', () => {
  it('free user at the 100-card limit → limit_reached (403), no insert (AC5)', async () => {
    const repo = makeRepo({ countByUser: vi.fn(async () => 100) })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(100),
      logger: { error: vi.fn() },
    })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'limit_reached',
    })
    expect(repo.create).not.toHaveBeenCalled()
  })

  it('pro user (card_limit null) past 100 → inserted, no limit check (AC5/AC9)', async () => {
    const repo = makeRepo({ countByUser: vi.fn(async () => 150) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(null) })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
    expect(repo.create).toHaveBeenCalledWith('user-123', MOCK_CARD)
    // Pro short-circuits before counting — the count query is never issued.
    expect(repo.countByUser).not.toHaveBeenCalled()
  })

  it('free user at exactly 100 RE-SAVING an already-stored card → NOT 403 (idempotent, AC13)', async () => {
    const repo = makeRepo({
      countByUser: vi.fn(async () => 100),
      existsForUser: vi.fn(async () => true), // this id is already the user's
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
    expect(repo.existsForUser).toHaveBeenCalledWith('user-123', MOCK_CARD.id)
    expect(repo.create).toHaveBeenCalledWith('user-123', MOCK_CARD)
  })

  it('under-limit free user → inserted, membership probe skipped (AC1)', async () => {
    const repo = makeRepo({ countByUser: vi.fn(async () => 42) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(100) })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
    expect(repo.create).toHaveBeenCalled()
    // Below the cap → no need to probe membership.
    expect(repo.existsForUser).not.toHaveBeenCalled()
  })

  it('a failing limit precheck (count) maps to serviceUnavailable (503), not a limit rejection', async () => {
    const repo = makeRepo({
      countByUser: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({
      repository: repo,
      profilesService: makeProfilesService(100),
      logger: { error: vi.fn() },
    })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
    expect(repo.create).not.toHaveBeenCalled()
  })

  it('a profile-read DomainError propagates unchanged (not re-wrapped to 503)', async () => {
    const repo = makeRepo()
    const profilesService = makeProfilesService(100)
    profilesService.getProfile = vi.fn(async () => { throw serviceUnavailable() })
    const service = createCardsService({ repository: repo, profilesService, logger: { error: vi.fn() } })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
    expect(repo.create).not.toHaveBeenCalled()
  })
})

describe('CardsService.bulkCreate', () => {
  it('delegates to repository.bulkCreate with userId and cards (AC2/AC7)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await service.bulkCreate('user-123', [MOCK_CARD])
    expect(repo.bulkCreate).toHaveBeenCalledWith('user-123', [MOCK_CARD])
  })

  it('empty array does not throw (no-op success)', async () => {
    const repo = makeRepo({ bulkCreate: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService() })
    await expect(service.bulkCreate('user-123', [])).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC8)', async () => {
    const repo = makeRepo({
      bulkCreate: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn() } })
    await expect(service.bulkCreate('user-123', [MOCK_CARD])).rejects.toMatchObject({
      code: 'service_unavailable',
    })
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
    const service = createCardsService({ repository: repo, profilesService: makeProfilesService(), logger: { error: vi.fn() } })
    await expect(service.delete('user-123', 'card-id-abc')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})
