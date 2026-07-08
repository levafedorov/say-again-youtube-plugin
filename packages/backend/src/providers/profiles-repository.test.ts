// Regression guard for the profiles repository boundary. The supabase client is
// faked (this file owns the ONLY supabase-js import for profiles) so we can assert
// the exact column set written by updateProfile — the PATCH data-loss guard: an
// absent field must NEVER be coerced to NULL.
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseProfilesRepository } from './profiles-repository.js'

// Captures the last `.update(payload).eq(col, val)` call so a test can inspect the
// exact columns sent to the DB.
function makeFakeClient() {
  const eq = vi.fn((_col: string, _val: string) => Promise.resolve({ error: null }))
  const update = vi.fn((_payload: Record<string, unknown>) => ({ eq }))
  const from = vi.fn(() => ({ update }))
  return { client: { from } as unknown as SupabaseClient, update, eq }
}

describe('ProfilesRepository.updateProfile (PATCH data-loss guard)', () => {
  it('writes ONLY the keys present in the body (partial PATCH)', async () => {
    const { client, update, eq } = makeFakeClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.updateProfile('user-123', { hover_to_pause: true })

    // native_language was NOT sent → it must not appear in the UPDATE (no NULL wipe).
    expect(update).toHaveBeenCalledWith({ hover_to_pause: true })
    expect(update.mock.calls[0][0]).not.toHaveProperty('native_language')
    expect(eq).toHaveBeenCalledWith('user_id', 'user-123')
  })

  it('preserves an explicit null native_language (clearing is intentional)', async () => {
    const { client, update } = makeFakeClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.updateProfile('user-123', { native_language: null, hover_to_pause: false })

    expect(update).toHaveBeenCalledWith({ native_language: null, hover_to_pause: false })
  })

  it('is a no-op UPDATE for an empty body (never wipes both columns)', async () => {
    const { client, update } = makeFakeClient()
    const repo = createSupabaseProfilesRepository(client)

    await repo.updateProfile('user-123', {})

    expect(update).not.toHaveBeenCalled()
  })
})

// A select().eq().single() fake capturing the selected columns + eq scope, so a
// test can assert the internal-only stripe_customer_id read (Story 4.3, AC10).
function makeSelectClient(result: { data: unknown; error: unknown }) {
  const single = vi.fn(() => Promise.resolve(result))
  const eq = vi.fn((_col: string, _val: string) => ({ single }))
  const select = vi.fn((_cols: string) => ({ eq }))
  const from = vi.fn(() => ({ select }))
  return { client: { from } as unknown as SupabaseClient, select, eq, single }
}

describe('ProfilesRepository.getStripeCustomerId (internal-only read, AC10)', () => {
  it('selects ONLY stripe_customer_id, scoped to the user id', async () => {
    const { client, select, eq } = makeSelectClient({
      data: { stripe_customer_id: 'cus_123' },
      error: null,
    })
    const repo = createSupabaseProfilesRepository(client)

    const id = await repo.getStripeCustomerId('user-123')

    expect(select).toHaveBeenCalledWith('stripe_customer_id')
    expect(eq).toHaveBeenCalledWith('user_id', 'user-123')
    expect(id).toBe('cus_123')
  })

  it('returns null when the column is null (never subscribed)', async () => {
    const { client } = makeSelectClient({ data: { stripe_customer_id: null }, error: null })
    const repo = createSupabaseProfilesRepository(client)

    expect(await repo.getStripeCustomerId('user-123')).toBeNull()
  })

  it('throws the raw PostgREST error on a store failure (the service maps it)', async () => {
    const { client } = makeSelectClient({ data: null, error: { code: 'XXALL' } })
    const repo = createSupabaseProfilesRepository(client)

    await expect(repo.getStripeCustomerId('user-123')).rejects.toEqual({ code: 'XXALL' })
  })
})
