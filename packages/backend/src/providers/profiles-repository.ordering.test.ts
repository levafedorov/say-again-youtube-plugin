// DW-44 / DD-42 — the boundary where the subscription write stops being a bare
// "set the status" and becomes a conditional one, and the boundary that must stay
// exactly as blind to the new column as it is today.
//
// Two halves, both taken from item 3's public interface in the batch journal:
//
//   C1's guard — `setSubscriptionByStripeCustomerId` / `setSubscriptionByUserId`
//   carry a `syncedAt` and go through `public.apply_subscription_status(...)`,
//   whose `where` is what actually drops a stale write. If the repository still
//   issues a plain UPDATE, the comparison happens nowhere and the guard is
//   decoration.
//
//   C6 — no client route may read or write the new state. `GET /profile` selects
//   its columns by name, so the guard is on that list.
//
// Written from the acceptance and the interface, not from the fix.
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GetProfileResponseSchema } from '@say-again/shared'
import { createSupabaseProfilesRepository } from './profiles-repository.js'

const USER_UUID = '11111111-2222-4333-8444-555555555555'
const CUSTOMER = 'cus_repo_ordering'
const SYNCED_AT = '2026-08-14T09:15:30.250Z'

/**
 * A Supabase client that records everything: rpc calls, plain-table updates and
 * the exact column list of every select. The rpc answer is deliberately a
 * permissive shape — these tests assert what the repository SENDS, never how it
 * unpacks the reply, because the reply shape is not part of the interface the
 * test author was given.
 */
function makeRecordingClient(rpcResult: { data: unknown; error: unknown } = { data: [{ matched: true, applied: true, previous_customer_id: null }], error: null }) {
  const rpc = vi.fn(async (_fn: string, _params: Record<string, unknown>) => rpcResult)

  const selects: string[] = []
  const updates: Record<string, unknown>[] = []

  const eqSelect = vi.fn(() => ({
    single: vi.fn(async () => ({ data: { native_language: null, hover_to_pause: null, subscription_status: 'free' }, error: null })),
    maybeSingle: vi.fn(async () => ({ data: { stripe_customer_id: null }, error: null })),
  }))
  const select = vi.fn((cols: string) => {
    selects.push(cols)
    return { eq: eqSelect }
  })
  const updateEq = vi.fn(() => ({
    select: vi.fn(async () => ({ data: [{ user_id: USER_UUID }], error: null })),
    then: undefined,
  }))
  const update = vi.fn((payload: Record<string, unknown>) => {
    updates.push(payload)
    return { eq: updateEq }
  })
  const from = vi.fn(() => ({ select, update }))

  return {
    client: { from, rpc } as unknown as SupabaseClient,
    rpc,
    selects,
    updates,
  }
}

describe('C1: the subscription write is conditional in the database, not a bare overwrite', () => {
  it('a cancellation resolved by Stripe customer id goes through apply_subscription_status', async () => {
    const { client, rpc } = makeRecordingClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.setSubscriptionByStripeCustomerId(CUSTOMER, 'canceled', SYNCED_AT)

    expect(rpc).toHaveBeenCalled()
    expect(rpc.mock.calls[0][0]).toBe('apply_subscription_status')
  })

  it('it hands the database the customer, the status and the moment we read it — all three', async () => {
    const { client, rpc } = makeRecordingClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.setSubscriptionByStripeCustomerId(CUSTOMER, 'canceled', SYNCED_AT)

    expect(rpc, 'the write never reached apply_subscription_status at all').toHaveBeenCalled()
    // Parameter NAMES are not part of the interface handed to this test author,
    // so this asserts the values arrived, not what they are called.
    const params = Object.values(rpc.mock.calls[0][1] ?? {})
    expect(params, 'the stripe customer id must reach the function').toContain(CUSTOMER)
    expect(params, 'the status must reach the function').toContain('canceled')
    expect(params, 'the synced-at stamp must reach the function — it is the whole guard').toContain(SYNCED_AT)
  })

  it('a first checkout resolved by user id goes through the same function, with its stamp', async () => {
    const { client, rpc } = makeRecordingClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.setSubscriptionByUserId(USER_UUID, 'active', CUSTOMER, SYNCED_AT)

    expect(rpc, 'the write never reached apply_subscription_status at all').toHaveBeenCalled()
    expect(rpc.mock.calls[0][0]).toBe('apply_subscription_status')
    const params = Object.values(rpc.mock.calls[0][1] ?? {})
    expect(params).toContain(USER_UUID)
    expect(params).toContain(CUSTOMER)
    expect(params).toContain('active')
    expect(params).toContain(SYNCED_AT)
  })

  it('the status is never written by a plain UPDATE any more — a plain UPDATE compares against nothing', async () => {
    const { client, updates } = makeRecordingClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.setSubscriptionByStripeCustomerId(CUSTOMER, 'canceled', SYNCED_AT)
    await repo.setSubscriptionByUserId(USER_UUID, 'active', CUSTOMER, SYNCED_AT)

    const statusWrites = updates.filter((u) => 'subscription_status' in u)
    expect(statusWrites, `subscription_status was written by ${statusWrites.length} plain UPDATE(s)`).toEqual([])
  })

  it('a store failure still propagates raw, so the service can answer 503 and Stripe redelivers', async () => {
    const { client } = makeRecordingClient({ data: null, error: Object.assign(new Error('connection terminated'), { code: '08006' }) })
    const repo = createSupabaseProfilesRepository(client)

    await expect(repo.setSubscriptionByStripeCustomerId(CUSTOMER, 'canceled', SYNCED_AT)).rejects.toBeTruthy()
  })
})

describe('C6: the new state is server-internal — no client route can read it', () => {
  it('GET /profile still selects only the three columns it has always selected', async () => {
    const { client, selects } = makeRecordingClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.getProfile(USER_UUID)

    expect(selects.length).toBeGreaterThan(0)
    for (const cols of selects) {
      expect(cols, `getProfile selected: ${cols}`).not.toContain('subscription_synced_at')
    }
    expect(selects[0]).toBe('native_language, hover_to_pause, subscription_status')
  })

  it('the settings a signed-in person edits can never touch the new column', async () => {
    const { client, updates } = makeRecordingClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.updateProfile(USER_UUID, { native_language: 'ru', hover_to_pause: true })

    for (const payload of updates) {
      expect(Object.keys(payload)).not.toContain('subscription_synced_at')
    }
  })

  it('the shape the extension is given by GET /profile is unchanged — four fields, and none of them is the new one', () => {
    const parsed = GetProfileResponseSchema.parse({
      native_language: 'ru',
      hover_to_pause: false,
      subscription_status: 'active',
      card_limit: null,
      // A row that had started leaking the column would arrive looking like this;
      // the contract must not carry it through.
      subscription_synced_at: SYNCED_AT,
    })
    expect(Object.keys(parsed).sort()).toEqual([
      'card_limit',
      'hover_to_pause',
      'native_language',
      'subscription_status',
    ])
  })
})
