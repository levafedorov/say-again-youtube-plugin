import { describe, it, expect, vi } from 'vitest'
import { createCardsService } from './cards-service.js'
import type { CardsRepository } from '../providers/cards-repository.js'
import { serviceUnavailable } from './errors.js'
import type { Card } from '@say-again/shared'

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
    ...overrides,
  }
}

describe('CardsService.list', () => {
  it('delegates to repository.listByUser with userId (AC7/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo })
    const result = await service.list('user-123')
    expect(repo.listByUser).toHaveBeenCalledWith('user-123')
    expect(result).toEqual([MOCK_CARD])
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      listByUser: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.list('user-123')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.create', () => {
  it('delegates to repository.create with userId and card (AC2/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo })
    await service.create('user-123', MOCK_CARD)
    expect(repo.create).toHaveBeenCalledWith('user-123', MOCK_CARD)
  })

  it('idempotent-success path (no throw from repo) does not become 503 (AC2)', async () => {
    // When repo.create resolves normally (idempotent re-insert), service does NOT throw.
    const repo = makeRepo({ create: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo })
    await expect(service.create('user-123', MOCK_CARD)).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      create: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.create('user-123', MOCK_CARD)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.bulkCreate', () => {
  it('delegates to repository.bulkCreate with userId and cards (AC2/AC7)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo })
    await service.bulkCreate('user-123', [MOCK_CARD])
    expect(repo.bulkCreate).toHaveBeenCalledWith('user-123', [MOCK_CARD])
  })

  it('empty array does not throw (no-op success)', async () => {
    const repo = makeRepo({ bulkCreate: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo })
    await expect(service.bulkCreate('user-123', [])).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC8)', async () => {
    const repo = makeRepo({
      bulkCreate: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createCardsService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.bulkCreate('user-123', [MOCK_CARD])).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})

describe('CardsService.delete', () => {
  it('delegates to repository.deleteByUser with userId and id (AC3/AC8)', async () => {
    const repo = makeRepo()
    const service = createCardsService({ repository: repo })
    await service.delete('user-123', 'card-id-abc')
    expect(repo.deleteByUser).toHaveBeenCalledWith('user-123', 'card-id-abc')
  })

  it('idempotent-success on absent row (no throw from repo) does not become 503 (AC3)', async () => {
    const repo = makeRepo({ deleteByUser: vi.fn(async () => {}) })
    const service = createCardsService({ repository: repo })
    await expect(service.delete('user-123', 'nonexistent-id')).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC10)', async () => {
    const repo = makeRepo({
      deleteByUser: vi.fn(async () => { throw serviceUnavailable() }),
    })
    const service = createCardsService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.delete('user-123', 'card-id-abc')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})
