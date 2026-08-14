// DW-44 / C6 — the new subscription state is server-internal. A signed-in person
// asking the extension to refresh their account must not receive it, and must not
// be able to send it back.
//
// The other C6 checks live next to the repository (which columns are selected) and
// on the shared contract (which fields the response type carries). This one is the
// end of that chain: the REAL route over the REAL ProfilesService, with a
// repository that has already started leaking the column. If the leak reached the
// person, it would reach it here.
//
// Written from acceptance C6 and AC10/NFR13, not from the fix.
import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { createProfileRoute } from './profile.js'
import { createProfilesService } from '../../services/profiles-service.js'
import { errorHandler } from '../error-handler.js'
import type { ProfilesRepository, ProfileRow } from '../../providers/profiles-repository.js'
import type { MiddlewareHandler } from 'hono'

const USER_ID = 'user-uuid-123'

const authorized: MiddlewareHandler = async (c, next) => {
  c.set('userId', USER_ID)
  await next()
}

function buildApp(repository: ProfilesRepository) {
  const app = new Hono()
  app.onError(errorHandler)
  app.route('/profile', createProfileRoute(createProfilesService({ repository, logger: { error: vi.fn() } }), authorized))
  return app
}

function makeRepository(overrides: Partial<ProfilesRepository> = {}): ProfilesRepository {
  return {
    mergeSettings: vi.fn(async () => {}),
    // A row that ALSO carries the new column — i.e. the worst case, a repository
    // that started selecting it. Nothing downstream may pass it on.
    getProfile: vi.fn(async () =>
      ({
        native_language: 'ru',
        hover_to_pause: true,
        subscription_status: 'active',
        subscription_synced_at: '2026-08-14T09:15:30.250Z',
      }) as unknown as ProfileRow,
    ),
    updateProfile: vi.fn(async () => {}),
    getStripeCustomerId: vi.fn(async () => null),
    setSubscriptionByUserId: vi.fn(async () => ({ matched: true, applied: true, previousCustomerId: null })),
    setSubscriptionByStripeCustomerId: vi.fn(async () => ({ matched: true, applied: true })),
    ...overrides,
  }
}

describe('C6: GET /profile is unchanged — the person is given the same four things as before', () => {
  it('answers with exactly native_language, hover_to_pause, subscription_status and card_limit', async () => {
    const res = await buildApp(makeRepository()).request('/profile')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual([
      'card_limit',
      'hover_to_pause',
      'native_language',
      'subscription_status',
    ])
  })

  it('does not pass on the new server-internal state even when the row carries it', async () => {
    const res = await buildApp(makeRepository()).request('/profile')

    const body = await res.json()
    expect(body).not.toHaveProperty('subscription_synced_at')
    expect(JSON.stringify(body)).not.toContain('subscription_synced_at')
  })
})

describe('C6: PATCH /profile cannot write the new state', () => {
  it('a body that tries to set it is accepted, and the attempt never reaches the store', async () => {
    const repository = makeRepository()
    const res = await buildApp(repository).request('/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        native_language: 'en',
        subscription_synced_at: '2099-01-01T00:00:00.000Z',
        subscription_status: 'active',
      }),
    })

    expect(res.status).toBe(200)
    expect(repository.updateProfile).toHaveBeenCalledWith(USER_ID, { native_language: 'en' })
  })
})

describe('C6: POST /profile/merge cannot write the new state either', () => {
  it('the merge carries only the two settings, whatever the body claims', async () => {
    const repository = makeRepository()
    const res = await buildApp(repository).request('/profile/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        hover_to_pause: true,
        subscription_synced_at: '2099-01-01T00:00:00.000Z',
      }),
    })

    expect(res.status).toBe(200)
    expect(repository.mergeSettings).toHaveBeenCalledWith(USER_ID, { hover_to_pause: true })
  })
})
