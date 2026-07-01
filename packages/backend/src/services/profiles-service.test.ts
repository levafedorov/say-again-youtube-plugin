import { describe, it, expect, vi } from 'vitest'
import { createProfilesService } from './profiles-service.js'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import type { ProfileMergeRequest } from '@say-again/shared'

const MOCK_SETTINGS: ProfileMergeRequest = {
  native_language: 'ru',
  hover_to_pause: true,
}

function makeRepo(overrides: Partial<ProfilesRepository> = {}): ProfilesRepository {
  return {
    mergeSettings: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('ProfilesService.mergeSettings', () => {
  it('delegates to repository.mergeSettings with userId and settings (AC5/AC10)', async () => {
    const repo = makeRepo()
    const service = createProfilesService({ repository: repo })
    await service.mergeSettings('user-123', MOCK_SETTINGS)
    expect(repo.mergeSettings).toHaveBeenCalledWith('user-123', MOCK_SETTINGS)
  })

  it('no-fields case (empty settings) does not throw', async () => {
    const repo = makeRepo({ mergeSettings: vi.fn(async () => {}) })
    const service = createProfilesService({ repository: repo })
    await expect(service.mergeSettings('user-123', {})).resolves.toBeUndefined()
  })

  it('maps repo error to serviceUnavailable (AC8)', async () => {
    const repo = makeRepo({
      mergeSettings: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createProfilesService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.mergeSettings('user-123', MOCK_SETTINGS)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})
