// Regression guard for the cards repository boundary. The supabase client is faked (this
// file owns the ONLY supabase-js import for cards) so we can assert HOW the rating reaches
// the database — mirrors profiles-repository.test.ts.
//
// The point of these tests (review 2026-07-26): applyReview used to assemble the
// last-write-wins predicate as a PostgREST `or=(…)` filter STRING with the caller's
// `srs_reviewed_at` interpolated into it, where a comma separates conditions. It now calls
// the database function from migration 009 with bound parameters instead, so there is no
// string for a value to break out of.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseCardsRepository } from './cards-repository.js'

const REVIEW_STATE = {
  srs_due_at: '2026-08-01T00:00:00.000Z',
  srs_interval_days: 4,
  srs_ease: 2.5,
  srs_reps: 1,
  srs_reviewed_at: '2026-07-25T12:00:00.000Z',
}

// Captures the rpc call. `from` is included so a test can prove the table query builder —
// the only place a filter string could be built — is not used at all on this path.
function makeFakeClient(result: { error: unknown } = { error: null }) {
  const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({
    data: null,
    ...result,
  }))
  const from = vi.fn()
  return { client: { rpc, from } as unknown as SupabaseClient, rpc, from }
}

describe('CardsRepository.applyReview (DD-26 — no filter string is built)', () => {
  it('calls the apply_card_review function with every value as a bound argument', async () => {
    const { client, rpc, from } = makeFakeClient()
    const repo = createSupabaseCardsRepository(client)

    await repo.applyReview('user-123', 'card-abc', REVIEW_STATE)

    expect(rpc).toHaveBeenCalledWith('apply_card_review', {
      p_card_id: 'card-abc',
      p_user_id: 'user-123',
      p_due_at: REVIEW_STATE.srs_due_at,
      p_interval_days: REVIEW_STATE.srs_interval_days,
      p_ease: REVIEW_STATE.srs_ease,
      p_reps: REVIEW_STATE.srs_reps,
      p_reviewed_at: REVIEW_STATE.srs_reviewed_at,
    })
    // No .from(...).update(...).or(...) chain: the predicate lives in SQL now, so there is
    // no query-builder filter for a caller-supplied value to be spliced into.
    expect(from).not.toHaveBeenCalled()
  })

  it('hands a comma-bearing rating timestamp over VERBATIM as one argument', async () => {
    // The old code interpolated this into `or=(srs_reviewed_at.is.null,srs_reviewed_at.lt.
    // <value>)`, where the comma would start a condition of its own. As an rpc argument it
    // is just a (bad) string that Postgres will reject as a data exception — which the
    // service turns into a 400, not a retried 503.
    const hostile = '1970-01-01,srs_reviewed_at.gt.1970-01-01'
    const { client, rpc } = makeFakeClient()
    const repo = createSupabaseCardsRepository(client)

    await repo.applyReview('user-123', 'card-abc', { ...REVIEW_STATE, srs_reviewed_at: hostile })

    const args = rpc.mock.calls[0][1] as Record<string, unknown>
    expect(args.p_reviewed_at).toBe(hostile)
    // Nothing else was reshaped by the hostile value — it stayed a single argument.
    expect(Object.keys(args).sort()).toEqual([
      'p_card_id',
      'p_due_at',
      'p_ease',
      'p_interval_days',
      'p_reps',
      'p_reviewed_at',
      'p_user_id',
    ])
  })

  it('resolves when the function affects zero rows (older rating / deleted card)', async () => {
    // A void function that matched nothing returns no error — the service treats that as
    // success on purpose (DD-26); the repository must not invent a failure.
    const { client } = makeFakeClient({ error: null })
    const repo = createSupabaseCardsRepository(client)

    await expect(repo.applyReview('user-123', 'card-abc', REVIEW_STATE)).resolves.toBeUndefined()
  })

  it('throws the raw PostgREST error on failure (the service maps it, not us)', async () => {
    const { client } = makeFakeClient({ error: { code: '22007', message: 'invalid input syntax' } })
    const repo = createSupabaseCardsRepository(client)

    await expect(repo.applyReview('user-123', 'card-abc', REVIEW_STATE)).rejects.toEqual({
      code: '22007',
      message: 'invalid input syntax',
    })
  })
})

// The last-write-wins comparison itself is now SQL, not TypeScript, so a mocked client can
// no longer show that an older rating loses and a newer one wins — only the shipped
// migration can. This asserts the three parts of that predicate are still in the migration,
// so deleting or loosening any of them fails the suite instead of silently letting a stale
// rating from a second device overwrite a fresher schedule.
// Path note: migrations live in the repo-root `supabase/migrations/` under Supabase's
// timestamped naming, which is what `supabase db push` reads (DW-61 unification). The
// hand-numbered `packages/backend/migrations/` directory this test used to read is gone.
describe('migration 009 still carries the whole guard (DD-26)', () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        '../../../../supabase/migrations/20260727075115_cards_apply_review_fn.sql',
        import.meta.url,
      ),
    ),
    'utf8',
  )
    // Strip `--` comments (the predicate is documented line-by-line inside the WHERE
    // clause) and collapse whitespace, so re-wording a comment or re-indenting the SQL
    // does not break the assertions.
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')

  it('updates only the caller\'s own card', () => {
    expect(sql).toContain('where id = p_card_id and user_id = p_user_id')
  })

  it('accepts a rating only when it is NEWER than the stored one (or there is none yet)', () => {
    expect(sql).toContain('(srs_reviewed_at is null or srs_reviewed_at < p_reviewed_at)')
  })

  it('declares the rating timestamps as timestamptz, so they are typed parameters', () => {
    expect(sql).toContain('p_reviewed_at timestamptz')
    expect(sql).toContain('p_due_at timestamptz')
  })
})
