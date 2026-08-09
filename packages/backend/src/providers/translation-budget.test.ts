// The TranslationBudget boundary (DD-36): the ONE place that knows the day's
// character reservation is a Postgres function call. The supabase client is faked
// here — mirrors cards-repository.test.ts — so we can assert HOW the reservation
// reaches the database: which function, which argument names, and what a store
// failure does (it must THROW, so the service above can fail closed).
//
// Nothing in this file knows what the service does with the decision; that is
// translation-service.test.ts.
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseTranslationBudget } from './translation-budget.js'

// `rpc(...).single()` is the call shape fixed by DD-36: the function returns
// exactly one row (granted true or false), never a set the caller has to reduce.
function makeFakeClient(result: { data?: unknown; error?: unknown } = {}) {
  const single = vi.fn(async () => ({
    data: result.data ?? null,
    error: result.error ?? null,
  }))
  const rpc = vi.fn((_fn: string, _args: Record<string, unknown>) => ({ single }))
  const from = vi.fn()
  return { client: { rpc, from } as unknown as SupabaseClient, rpc, single, from }
}

const GRANTED_ROW = {
  granted: true,
  usage_day: '2026-08-09',
  used_characters: 1234,
}

describe('SupabaseTranslationBudget.reserve', () => {
  it('reserves by calling reserve_translation_budget with the characters and the budget', async () => {
    const { client, rpc, from } = makeFakeClient({ data: GRANTED_ROW })
    const budget = createSupabaseTranslationBudget(client, 20000)

    await budget.reserve(42)

    expect(rpc).toHaveBeenCalledWith('reserve_translation_budget', {
      p_characters: 42,
      p_budget: 20000,
    })
    // Exactly two bound arguments — in particular NO day is passed in: DD-36 puts
    // the UTC day in the database's hands so a skewed container cannot write into
    // yesterday.
    const args = rpc.mock.calls[0][1] as Record<string, unknown>
    expect(Object.keys(args).sort()).toEqual(['p_budget', 'p_characters'])
    // No table query builder on this path: the decision is one statement in SQL.
    expect(from).not.toHaveBeenCalled()
  })

  it('maps a granted row to a decision carrying the DATABASE day and the new total', async () => {
    const { client } = makeFakeClient({ data: GRANTED_ROW })
    const budget = createSupabaseTranslationBudget(client, 20000)

    await expect(budget.reserve(42)).resolves.toEqual({
      granted: true,
      day: '2026-08-09',
      used: 1234,
      budget: 20000,
    })
  })

  it('maps a refusal row to granted:false, carrying the unchanged total', async () => {
    const { client } = makeFakeClient({
      data: { granted: false, usage_day: '2026-08-09', used_characters: 19_998 },
    })
    const budget = createSupabaseTranslationBudget(client, 20000)

    await expect(budget.reserve(42)).resolves.toEqual({
      granted: false,
      day: '2026-08-09',
      used: 19_998,
      budget: 20000,
    })
  })

  it('THROWS when the store fails, so the service above can fail closed (DD-36)', async () => {
    // The opposite of the cache rule (T-30). A cache is an optimization, so
    // ignoring a broken one preserves correctness; the budget IS the policy, so a
    // reservation that cannot be taken must not read as "go ahead".
    const storeError = { message: 'PGRST202: function not found', code: 'PGRST202' }
    const { client } = makeFakeClient({ error: storeError })
    const budget = createSupabaseTranslationBudget(client, 20000)

    await expect(budget.reserve(42)).rejects.toBeTruthy()
  })

  it('passes a budget of 0 through unchanged — the kill switch reaches the database', async () => {
    const { client, rpc } = makeFakeClient({
      data: { granted: false, usage_day: '2026-08-09', used_characters: 0 },
    })
    const budget = createSupabaseTranslationBudget(client, 0)

    const decision = await budget.reserve(3)

    expect(rpc).toHaveBeenCalledWith('reserve_translation_budget', {
      p_characters: 3,
      p_budget: 0,
    })
    expect(decision.granted).toBe(false)
    expect(decision.budget).toBe(0)
  })
})
