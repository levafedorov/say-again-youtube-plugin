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
    getProfile: vi.fn(async () => ({
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'free',
    })),
    updateProfile: vi.fn(async () => {}),
    // Story 4.1 grew the interface with the webhook-owned subscription writers, and
    // Story 4.3 added the internal-only getStripeCustomerId — neither is exercised
    // by the ProfilesService, but both are required to satisfy the type.
    getStripeCustomerId: vi.fn(async () => null),
    setSubscriptionByUserId: vi.fn(async () => ({ matched: true, applied: true, previousCustomerId: null })),
    setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: true, applied: true })),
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

describe('ProfilesService.getProfile', () => {
  it('derives card_limit = null when subscription_status === active (AC10)', async () => {
    const repo = makeRepo({
      getProfile: vi.fn(async () => ({
        native_language: 'ru',
        hover_to_pause: true,
        subscription_status: 'active',
      })),
    })
    const service = createProfilesService({ repository: repo })
    const profile = await service.getProfile('user-123')
    expect(profile).toEqual({
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'active',
      card_limit: null,
    })
  })

  it('derives card_limit = 100 for a non-active subscription (AC10)', async () => {
    const repo = makeRepo({
      getProfile: vi.fn(async () => ({
        native_language: 'ru',
        hover_to_pause: true,
        subscription_status: 'free',
      })),
    })
    const service = createProfilesService({ repository: repo })
    const profile = await service.getProfile('user-123')
    expect(profile.card_limit).toBe(100)
  })

  it('defaults a null hover_to_pause from the store to false', async () => {
    const repo = makeRepo({
      getProfile: vi.fn(async () => ({
        native_language: null,
        hover_to_pause: null,
        subscription_status: 'free',
      })),
    })
    const service = createProfilesService({ repository: repo })
    const profile = await service.getProfile('user-123')
    expect(profile.hover_to_pause).toBe(false)
    expect(profile.native_language).toBeNull()
  })

  it('maps repo error to serviceUnavailable (AC8-class)', async () => {
    const repo = makeRepo({
      getProfile: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createProfilesService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.getProfile('user-123')).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })

  it('maps a missing row (PGRST116) to not_found, not serviceUnavailable', async () => {
    // A missing profile row is a permanent provisioning inconsistency, not a
    // transient outage — the client must not treat it as offline read-only.
    const repo = makeRepo({
      getProfile: vi.fn(async () => {
        throw Object.assign(new Error('no rows'), { code: 'PGRST116' })
      }),
    })
    const service = createProfilesService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.getProfile('user-123')).rejects.toMatchObject({
      code: 'not_found',
    })
  })
})

describe('ProfilesService.updateProfile', () => {
  it('delegates to repository.updateProfile with userId and settings (AC3)', async () => {
    const repo = makeRepo()
    const service = createProfilesService({ repository: repo })
    await service.updateProfile('user-123', MOCK_SETTINGS)
    expect(repo.updateProfile).toHaveBeenCalledWith('user-123', MOCK_SETTINGS)
  })

  it('maps repo error to serviceUnavailable (AC8-class)', async () => {
    const repo = makeRepo({
      updateProfile: vi.fn(async () => { throw new Error('db down') }),
    })
    const service = createProfilesService({ repository: repo, logger: { error: vi.fn() } })
    await expect(service.updateProfile('user-123', MOCK_SETTINGS)).rejects.toMatchObject({
      code: 'service_unavailable',
    })
  })
})
