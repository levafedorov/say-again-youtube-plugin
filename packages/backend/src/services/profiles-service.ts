// ProfilesService: vendor-agnostic user-scoped orchestration (DD §5.1).
// Mirrors cards-service.ts: depends on the ProfilesRepository interface only;
// maps store errors to serviceUnavailable (AC8); userId always the first arg.
import type { ProfileMergeRequest } from '@say-again/shared'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import { serviceUnavailable } from './errors.js'

export interface ProfilesService {
  mergeSettings(userId: string, settings: ProfileMergeRequest): Promise<void>
}

export interface ProfilesServiceDeps {
  repository: ProfilesRepository
  logger?: Pick<Console, 'error'>
}

export function createProfilesService(deps: ProfilesServiceDeps): ProfilesService {
  const logger = deps.logger ?? console

  return {
    async mergeSettings(userId, settings) {
      try {
        await deps.repository.mergeSettings(userId, settings)
      } catch (err) {
        logger.error('[profiles] mergeSettings failed', err)
        throw serviceUnavailable('Profile storage is temporarily unavailable.', err)
      }
    },
  }
}
