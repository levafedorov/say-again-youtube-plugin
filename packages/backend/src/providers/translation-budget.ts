// TranslationBudget boundary (DD-36, NFR21) — the `translation_usage` table, spent
// through one database function. Mirrors translations-cache.ts in shape and style: an
// interface the service depends on, one Supabase implementation behind it, raw errors
// thrown for the layer above to decide about.
//
// What it decides, and why it is here rather than in Node. `POST /translate` is public
// and every miss costs money at Google (DW-99). A counter held in this process would be
// decorative: Cloud Run scales to zero and horizontally, so the number would reset on
// every cold start and each instance would get a budget of its own. The one place every
// instance shares is Postgres, so the count lives there — and the decision is taken in
// the SAME statement that writes it, never by a number read here and trusted a moment
// later (that gap is exactly what DW-50 was).
//
// The unit is `text.length` — UTF-16 code units, the same unit the Zod 1000-character cap
// uses. It over-counts astral characters (an emoji costs two) and therefore errs toward
// refusing early, which is the safe direction for a spending cap. It is our accounting
// unit and is not promised to match a line on Google's invoice.
import type { SupabaseClient } from '@supabase/supabase-js'

export interface TranslationBudgetDecision {
  /** True ⇒ the characters are now recorded and the vendor may be called. */
  granted: boolean
  /**
   * The UTC day the decision was taken against, `YYYY-MM-DD`.
   *
   * Decided by the DATABASE, never by this process: one clock shared by every instance,
   * so a container with a skewed clock cannot write into yesterday, and there is no day
   * argument for a caller to get wrong.
   */
  day: string
  /**
   * Characters recorded against that day AFTER this decision. On a grant that includes
   * the characters just reserved; on a refusal it is the day's unchanged total (0 when
   * the day has no row yet), because a refusal writes nothing.
   */
  used: number
  /** The budget in force, echoed back so a log line needs no second source for it. */
  budget: number
}

export interface TranslationBudget {
  /**
   * Reserve `characters` against today's budget, atomically.
   *
   * Granted means they are already spent — there is no second call to confirm and no
   * refund if the vendor then fails (DD-36: a reservation counts what we may be BILLED
   * for, and a call we timed out on may have been executed and billed anyway).
   *
   * Throws the raw store error. The service treats that as fail-closed — the opposite of
   * its rule for the cache (T-30) — because the cache is an optimization and this is the
   * policy itself.
   */
  reserve(characters: number): Promise<TranslationBudgetDecision>
}

// Defined in migration 20260809090000_translate_daily_budget.sql, which — exactly like
// migrations 009 and 010 — must be applied BEFORE this backend is deployed. An absent
// function answers PGRST202, which reaches `reserve` as a store error and refuses every
// translation until it exists (fail closed, by design).
const RESERVE_FN = 'reserve_translation_budget'

interface ReserveRow {
  granted: boolean
  usage_day: string
  used_characters: number
}

export function createSupabaseTranslationBudget(
  client: SupabaseClient,
  budget: number,
): TranslationBudget {
  return {
    async reserve(characters) {
      // `.single()` because the function returns exactly one row by construction —
      // both branches of its body return one. Zero or two rows would mean the deployed
      // function is not the one this file was written against, and PostgREST turning
      // that into an error (rather than this code silently reading `data[0]`) is the
      // behaviour we want on a money path.
      const { data, error } = await client
        .rpc(RESERVE_FN, { p_characters: characters, p_budget: budget })
        .single<ReserveRow>()
      if (error) throw error
      return {
        granted: data.granted,
        day: data.usage_day,
        // bigint comes back from PostgREST as a JSON number here (the totals are far
        // below 2^53 — the cap itself is ≤ 1e9); Number() is belt-and-braces for the
        // string form some bigint settings produce.
        used: Number(data.used_characters),
        budget,
      }
    },
  }
}
