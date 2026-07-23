// ProfilesService: vendor-agnostic user-scoped orchestration (DD §5.1).
// Mirrors cards-service.ts: depends on the ProfilesRepository interface only;
// maps store errors to serviceUnavailable (AC8); userId always the first arg.
import type {
  ProfileMergeRequest,
  ProfileUpdateRequest,
  GetProfileResponse,
} from '@say-again/shared'
// Free-tier card limit (DD §6). An `active` subscription → unlimited (null). Sourced
// from the shared package so backend and extension share ONE limit constant.
import { FREE_CARD_LIMIT } from '@say-again/shared'
import type { ProfilesRepository } from '../providers/profiles-repository.js'
import { notFound, serviceUnavailable } from './errors.js'

// PostgREST "no rows returned" from .single(). A missing profile row is a
// provisioning inconsistency (the T-37 trigger should always create it), NOT a
// transient outage — so it must not be reported as service_unavailable (which the
// client would treat as a temporary offline condition and retry indefinitely).
function isMissingRowError(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'PGRST116'
}

export interface ProfilesService {
  mergeSettings(userId: string, settings: ProfileMergeRequest): Promise<void>
  getProfile(userId: string): Promise<GetProfileResponse>
  updateProfile(userId: string, settings: ProfileUpdateRequest): Promise<void>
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

    async getProfile(userId) {
      let row
      try {
        row = await deps.repository.getProfile(userId)
      } catch (err) {
        // A missing row is a permanent inconsistency, not a transient outage:
        // surface it as not_found (404) so the client reports an honest state
        // instead of a false "temporarily unavailable" offline read-only.
        if (isMissingRowError(err)) {
          logger.error('[profiles] getProfile: profile row missing (provisioning inconsistency)', err)
          throw notFound('Profile not found.', err)
        }
        logger.error('[profiles] getProfile failed', err)
        throw serviceUnavailable('Profile storage is temporarily unavailable.', err)
      }
      // card_limit is derived here (single source, DD §6/AC10): active → unlimited
      // (null), otherwise the free limit. hover_to_pause defaults to false for a
      // null cloud value (merge fill-null can leave it null); native_language
      // passes through as-is (the client applies its null default).
      return {
        native_language: row.native_language,
        hover_to_pause: row.hover_to_pause ?? false,
        subscription_status: row.subscription_status,
        card_limit: row.subscription_status === 'active' ? null : FREE_CARD_LIMIT,
      }
    },

    async updateProfile(userId, settings) {
      try {
        await deps.repository.updateProfile(userId, settings)
      } catch (err) {
        logger.error('[profiles] updateProfile failed', err)
        throw serviceUnavailable('Profile storage is temporarily unavailable.', err)
      }
    },
  }
}
