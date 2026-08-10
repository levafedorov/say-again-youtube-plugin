/**
 * DW-99 / DD-36 — the concurrency proof for the daily translation character budget.
 *
 * ===========================================================================
 * HOW TO RUN — from `packages/backend`, NOT from the repository root:
 *
 *   cd packages/backend
 *   pnpm exec tsx --env-file=.env scripts/verify-translate-budget-atomicity.mts
 *
 * The `pnpm --filter @say-again/backend exec …` spelling — the natural one to reach for,
 * and the one this repo used until DW-128 — does not work here, and the failure is not
 * obvious: `--env-file` is resolved by node against
 * the SHELL's working directory rather than against the filtered package, so run verbatim
 * from the root it dies with `node: .env: not found` — in both PowerShell and Bash, and
 * with no hint that the path was the problem. Hence the `cd`.
 *
 * It needs REAL dev credentials — `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from
 * `packages/backend/.env` — and it needs `reserve_translation_budget` from
 * `supabase/migrations/*_translate_daily_budget.sql` to be applied to that project.
 * It is DELIBERATELY NOT part of `pnpm --filter @say-again/backend test`: that suite is
 * hermetic and offline, and must stay that way. This file is not named `*.test.ts` for
 * exactly that reason.
 *
 * It touches exactly ONE row — today's row in `public.translation_usage` — which it
 * resets before each scenario and DELETES in a `finally`. That row is the day's real
 * counter, so running this against a project that is serving traffic will discard that
 * day's recorded usage. On dev that is nothing; it must never be pointed at production,
 * and it refuses to be.
 * ===========================================================================
 *
 * WHY THIS FILE EXISTS AT ALL.
 *
 * DD-36's claim is a claim about SIMULTANEITY: that N callers arriving at the same
 * instant at the edge of the budget consume it once each and never overshoot it. A
 * mocked budget cannot prove that — it can only prove that the service calls a member.
 * The shape this replaces (read the day's total, decide in Node, then add) would pass
 * every mock-level test in the suite and still let a burst straight through, and a burst
 * is precisely the abuse this exists to stop (DW-99), not an edge case. So this runs N
 * genuinely parallel reservations, from N independent supabase-js clients, against the
 * real database, and adds up what they were granted.
 *
 * It also carries the assertions the service suite cannot keep now that the decision
 * lives in SQL: that a REFUSAL WRITES NOTHING, that the day comes from the DATABASE and
 * not from a caller, and that BOTH ENDS of the reservation's range are refused: a request
 * larger than the whole budget (the one case the plain `insert … on conflict` would
 * otherwise grant, because with no conflicting row the `DO UPDATE … WHERE` never runs)
 * and a zero-or-negative one (which would otherwise SUBTRACT from the day, handing budget
 * back and reopening a spent day — found by the track-A review, measured at
 * `characters_used = -400` on a day whose budget was 100).
 *
 * Everything below is written against the published interface only
 * (`createSupabaseTranslationBudget().reserve`, DEV_RULES §13.6) — with the single,
 * declared exception of the negative control, which by its nature has to write SQL of its
 * own, because the thing it must reproduce is the shape that does NOT exist in `src`.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseTranslationBudget } from '../src/providers/translation-budget.js'
import { createSupabaseClient } from '../src/providers/supabase.js'
import { DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET } from '../src/config/env.js'

// ── environment ────────────────────────────────────────────────────────────
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error(
    'Missing SUPABASE_URL / SUPABASE_SECRET_KEY.\n' +
      'Run with:  cd packages/backend  &&  pnpm exec tsx --env-file=.env scripts/verify-translate-budget-atomicity.mts\n' +
      '(The `cd` matters: --env-file resolves against the shell\'s directory, not the filtered package.)',
  )
  process.exit(2)
}
if (/orjlvnxrtpmpnzklhkcf/.test(SUPABASE_URL)) {
  console.error('REFUSING TO RUN: that is the PRODUCTION Supabase project. Dev only.')
  process.exit(2)
}

const PARALLEL = 10
const USAGE_TABLE = 'translation_usage'

// ── result bookkeeping ─────────────────────────────────────────────────────
type Check = { name: string; criterion: string; ok: boolean; detail: string }
const checks: Check[] = []
function check(name: string, criterion: string, ok: boolean, detail: string) {
  checks.push({ name, criterion, ok, detail })
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  [${criterion}] ${name}\n        ${detail}`)
}

// ── clients ────────────────────────────────────────────────────────────────
/** The admin client is used ONLY for seeding and verification, never for the thing under test. */
const admin: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

/** N independent clients, so N parallel calls really are N parallel connections. */
const clients = Array.from({ length: PARALLEL }, () =>
  createSupabaseClient(SUPABASE_URL!, SUPABASE_SECRET_KEY!),
)

// ── fixtures ───────────────────────────────────────────────────────────────

/**
 * Today as the DATABASE sees it. Read from Postgres rather than computed in Node on
 * purpose: the function's own day comes from `now()`, and a probe that used this
 * machine's clock would be asserting against a second, possibly disagreeing, source —
 * which is the very confusion DD-36 removed by not taking a day parameter.
 */
async function dbToday(): Promise<string> {
  const { data, error } = await admin.rpc('reserve_translation_budget', {
    p_characters: 1,
    p_budget: 0, // refused, so this probe of the clock writes nothing
  })
  if (error) throw new Error(`dbToday: ${error.message}`)
  const row = Array.isArray(data) ? data[0] : data
  return row.usage_day as string
}

/** Put today's counter at exactly `used`, bypassing the code under test. */
async function resetTo(day: string, used: number) {
  const del = await admin.from(USAGE_TABLE).delete().eq('usage_date', day)
  if (del.error) throw new Error(`reset delete: ${del.error.message}`)
  if (used === 0) return
  const { error } = await admin
    .from(USAGE_TABLE)
    .insert({ usage_date: day, characters_used: used })
  if (error) throw new Error(`seed usage: ${error.message}`)
}

/** The day's stored total, or null when the row does not exist at all. */
async function storedTotal(day: string): Promise<number | null> {
  const { data, error } = await admin
    .from(USAGE_TABLE)
    .select('characters_used')
    .eq('usage_date', day)
    .maybeSingle()
  if (error) throw new Error(`storedTotal: ${error.message}`)
  return data === null ? null : Number(data.characters_used)
}

/**
 * Fire `calls` at the same instant and measure how simultaneous they actually were.
 * The overlap number is the evidence: "10 answers" proves nothing if they ran one after
 * another, so we report the largest number of calls that were in flight at one instant.
 */
async function inParallel<T>(calls: Array<() => Promise<T>>): Promise<{ results: T[]; maxInFlight: number }> {
  const spans: Array<{ t0: number; t1: number }> = []
  const results = await Promise.all(
    calls.map(async (fn) => {
      const t0 = performance.now()
      try {
        return await fn()
      } finally {
        spans.push({ t0, t1: performance.now() })
      }
    }),
  )
  const events = spans.flatMap((s) => [{ t: s.t0, d: 1 }, { t: s.t1, d: -1 }]).sort((a, b) => a.t - b.t || a.d - b.d)
  let cur = 0
  let maxInFlight = 0
  for (const e of events) {
    cur += e.d
    if (cur > maxInFlight) maxInFlight = cur
  }
  return { results, maxInFlight }
}

/** Open every connection before the race, so TLS setup cannot serialise it. */
async function warmUp() {
  await Promise.all(clients.map((c) => c.from(USAGE_TABLE).select('usage_date').limit(1)))
}

// ── scenarios ──────────────────────────────────────────────────────────────

/**
 * NEGATIVE CONTROL — this is the one scenario that must NOT hold.
 *
 * Everything else here is a green light, and a green light means nothing if the race
 * cannot be lost in the first place. Ten refusals prove atomicity only if ten callers
 * that DIDN'T serialise would visibly break the budget on this same machine, against
 * this same project, at this same parallelism. So this scenario reproduces the naive
 * shape — read the day's total, decide in Node, then add — and asserts that it
 * OVERSHOOTS. If it ever stops overshooting, the probe below has gone blind and its
 * passes must not be believed: report the run as inconclusive, not as proof.
 *
 * This is the ONE place in this file that writes SQL of its own rather than calling the
 * published interface, and it has to: the shape it reproduces is the shape that
 * deliberately does not exist in `src`.
 */
async function scenarioNegativeControl(day: string, budget: number, chars: number) {
  console.log(`\n▸ Negative control: the naive read-then-write shape must lose this race`)
  await resetTo(day, budget - chars) // exactly one request's worth of room left
  await warmUp()
  const { results, maxInFlight } = await inParallel(
    clients.map((client) => async () => {
      const { data } = await client
        .from(USAGE_TABLE)
        .select('characters_used')
        .eq('usage_date', day)
        .maybeSingle()
      const used = data === null ? 0 : Number(data.characters_used)
      if (used + chars > budget) return 'refused' as const
      const { error } = await client
        .from(USAGE_TABLE)
        .update({ characters_used: used + chars, updated_at: new Date().toISOString() })
        .eq('usage_date', day)
      return error ? ('refused' as const) : ('granted' as const)
    }),
  )
  const granted = results.filter((r) => r === 'granted').length
  // The naive shape's damage is not only "too many granted" — a lost update means the
  // COUNTER itself is wrong, so what the day would really have spent is granted × chars.
  const wouldHaveSpent = budget - chars + granted * chars
  check(
    'read-then-write DOES overshoot at this parallelism — so the probe below has teeth',
    'control',
    granted > 1 && wouldHaveSpent > budget,
    `${granted} of ${PARALLEL} were granted (max ${maxInFlight} in flight); ` +
      `that is ${wouldHaveSpent} characters actually sent to the vendor against a budget of ${budget}` +
      (granted > 1 ? '' : ' — THE RACE DID NOT REPRODUCE, treat every pass below as UNPROVEN'),
  )
  check(
    'and the naive counter ends up UNDER-counting what it let through (the lost update)',
    'control',
    (await storedTotal(day)) !== wouldHaveSpent,
    `stored counter = ${await storedTotal(day)}, characters actually granted = ${wouldHaveSpent}`,
  )
}

/**
 * THE LOAD-BEARING ONE: N reservations arriving at the same instant with room for exactly
 * one must consume that room once, and the day must never end past its budget (DD-36).
 */
async function scenarioEdgeRace(day: string, budget: number, chars: number, label: string) {
  console.log(`\n▸ ${label}: ${PARALLEL} simultaneous reservations of ${chars} with only ${chars} left of ${budget}`)
  await resetTo(day, budget - chars)
  await warmUp()
  const budgets = clients.map((c) => createSupabaseTranslationBudget(c, budget))
  const { results, maxInFlight } = await inParallel(budgets.map((b) => () => b.reserve(chars)))
  const granted = results.filter((r) => r.granted).length
  const refused = results.length - granted
  const final = await storedTotal(day)
  check(
    `exactly one of ${PARALLEL} simultaneous reservations is granted, the rest are refused`,
    'DD-36',
    granted === 1 && refused === PARALLEL - 1,
    `granted=${granted} refused=${refused} (max ${maxInFlight} calls in flight at once)`,
  )
  check(
    `the day never exceeds its budget of ${budget}`,
    'DD-36',
    final === budget,
    `characters recorded afterwards = ${final} (budget ${budget})`,
  )
  check(
    'every granted answer reports the day total INCLUDING its own reservation',
    'DD-36',
    results.filter((r) => r.granted).every((r) => r.used === budget),
    `granted answers reported used = [${results.filter((r) => r.granted).map((r) => r.used).join(', ')}]`,
  )
  check(
    'every refusal reports the day total UNCHANGED by it',
    'DD-36',
    results.filter((r) => !r.granted).every((r) => r.used === budget),
    `refused answers reported used = [${results.filter((r) => !r.granted).map((r) => r.used).join(', ')}]`,
  )
}

/** The same race with room for several: the budget is spent exactly, not approximately. */
async function scenarioPartialRoom(day: string, budget: number, chars: number, room: number) {
  console.log(`\n▸ ${PARALLEL} simultaneous reservations of ${chars} into room for exactly ${room} of them`)
  await resetTo(day, budget - room * chars)
  await warmUp()
  const budgets = clients.map((c) => createSupabaseTranslationBudget(c, budget))
  const { results, maxInFlight } = await inParallel(budgets.map((b) => () => b.reserve(chars)))
  const granted = results.filter((r) => r.granted).length
  const final = await storedTotal(day)
  check(
    `exactly ${room} of ${PARALLEL} are granted — no more, and no fewer`,
    'DD-36',
    granted === room,
    `granted=${granted} of ${PARALLEL} (max ${maxInFlight} in flight)`,
  )
  check(
    'the day lands exactly on the budget, never past it',
    'DD-36',
    final === budget,
    `characters recorded afterwards = ${final} (budget ${budget})`,
  )
}

/** DD-36: "zero rows returned means refused AND nothing was written" — taken literally. */
async function scenarioRefusalWritesNothing(day: string, budget: number) {
  console.log(`\n▸ A refusal must write NOTHING — the counter and its updated_at both untouched`)
  await resetTo(day, budget)
  const before = await admin
    .from(USAGE_TABLE)
    .select('characters_used, updated_at')
    .eq('usage_date', day)
    .maybeSingle()
  const answer = await createSupabaseTranslationBudget(clients[0], budget).reserve(1)
  const after = await admin
    .from(USAGE_TABLE)
    .select('characters_used, updated_at')
    .eq('usage_date', day)
    .maybeSingle()
  check('a reservation at the cap is refused', 'DD-36', !answer.granted, `granted = ${answer.granted}`)
  check(
    'the stored counter is untouched by the refusal',
    'DD-36',
    Number(after.data?.characters_used) === budget,
    `characters_used = ${after.data?.characters_used} (budget ${budget})`,
  )
  check(
    'and the row was not even re-stamped — updated_at is identical, so no write happened',
    'DD-36',
    before.data?.updated_at === after.data?.updated_at,
    `updated_at before = ${before.data?.updated_at}, after = ${after.data?.updated_at}`,
  )
  check(
    'the refusal still reports the day and the total, so the log line needs no second read',
    'DD-36',
    answer.day === day && answer.used === budget && answer.budget === budget,
    `decision = ${JSON.stringify(answer)}`,
  )
}

/**
 * The one case a plain `insert … on conflict do update … where` gets WRONG on its own:
 * with no row for today there is no conflict, so the WHERE never runs and a request
 * bigger than the entire budget would be granted. DD-36 handles it with an explicit
 * refusal ahead of the statement, and this is the check that it is really there.
 */
async function scenarioBiggerThanTheWholeBudget(day: string) {
  console.log(`\n▸ A single request larger than the WHOLE budget must be refused — even on an empty day`)
  await resetTo(day, 0)
  const answer = await createSupabaseTranslationBudget(clients[0], 100).reserve(101)
  const row = await storedTotal(day)
  check(
    'a 101-character request against a budget of 100 is refused on a day with no row yet',
    'DD-36',
    !answer.granted,
    `granted = ${answer.granted} — a "true" here means the empty-day branch is unguarded`,
  )
  check(
    'and it created no row at all',
    'DD-36',
    row === null,
    `row for ${day} present = ${row !== null} (characters_used = ${row})`,
  )
  check(
    'the refusal still reports today and a zero total',
    'DD-36',
    answer.day === day && answer.used === 0,
    `decision = ${JSON.stringify(answer)}`,
  )
}

/**
 * The other end of the range, found by the track-A review.
 *
 * A NEGATIVE reservation passes a ceiling test trivially and then SUBTRACTS from the
 * day's total. It does not merely fail to spend budget — it hands budget back, and on a
 * full day it reopens the vendor and borrows into tomorrow's spending. Measured on this
 * same dev project before the fix: with the day full at 100 of 100,
 * `reserve(-500)` answered granted and left `characters_used = -400`.
 *
 * It is not reachable through the shipped caller (only service_role may execute the
 * function, and the backend passes `text.length` for a string Zod has already required to
 * hold a non-whitespace character), which is why the fix is two words rather than an
 * architecture. This scenario is what keeps those two words from being deleted as
 * redundant by someone who checks only the caller.
 */
async function scenarioNonPositiveReservation(day: string, budget: number) {
  console.log(`\n▸ A negative or zero reservation must be refused — it must never hand budget BACK`)
  await resetTo(day, budget) // the day is full: a subtraction here would reopen the vendor
  const b = createSupabaseTranslationBudget(clients[0], budget)
  const negative = await b.reserve(-500)
  const afterNegative = await storedTotal(day)
  const zero = await b.reserve(0)
  const afterZero = await storedTotal(day)
  check(
    'a negative reservation against a FULL day is refused',
    'range',
    !negative.granted,
    `granted = ${negative.granted} — a "true" here means the day can be un-spent by its own caller`,
  )
  check(
    'and it did not move the counter, let alone drive it negative',
    'range',
    afterNegative === budget,
    `characters_used = ${afterNegative} (budget ${budget}); before the fix this read ${budget - 500}`,
  )
  check(
    'a zero-character reservation is refused too — it buys nothing and must not answer granted',
    'range',
    !zero.granted,
    `granted = ${zero.granted}`,
  )
  check(
    'and the counter is still exactly where it was',
    'range',
    afterZero === budget,
    `characters_used = ${afterZero} (budget ${budget})`,
  )
}

/**
 * The smallest version of the same bug, and the one that contradicted a documented
 * promise: `reserve(0)` against a budget of 0 used to answer GRANTED and create a row,
 * even though 0 is the kill switch meaning "do not go to the vendor at all today".
 */
async function scenarioZeroAgainstTheKillSwitch(day: string) {
  console.log(`\n▸ reserve(0) against the kill switch must be refused, and must create no row`)
  await resetTo(day, 0)
  const answer = await createSupabaseTranslationBudget(clients[0], 0).reserve(0)
  const row = await storedTotal(day)
  check(
    'a zero-character reservation against a budget of 0 is refused',
    'range',
    !answer.granted,
    `granted = ${answer.granted} — the kill switch must never answer granted, for any input`,
  )
  check(
    'and no usage row was created by it',
    'range',
    row === null,
    `row for ${day} present = ${row !== null} (characters_used = ${row})`,
  )
}

/**
 * The kill switch (NFR21: the budget is configuration, not a constant in code). A budget
 * of 0 means the vendor is never reached that day, enforced by this same path rather than
 * by a special case anywhere above it.
 */
async function scenarioKillSwitch(day: string) {
  console.log(`\n▸ A budget of 0 is the kill switch — nothing is ever granted and nothing is written`)
  await resetTo(day, 0)
  const budgets = clients.map((c) => createSupabaseTranslationBudget(c, 0))
  const { results } = await inParallel(budgets.map((b, i) => () => b.reserve(i + 1)))
  const row = await storedTotal(day)
  check(
    'every reservation against a budget of 0 is refused',
    'NFR21',
    results.every((r) => !r.granted),
    `granted = ${results.filter((r) => r.granted).length} of ${results.length}`,
  )
  check('and no usage row was written', 'NFR21', row === null, `row present = ${row !== null}`)
}

/**
 * The day is the DATABASE's and it is a real UTC calendar date (NFR21: "the day boundary
 * is UTC"). No caller passes a day and none can, so a container with a skewed clock
 * cannot write into yesterday.
 */
async function scenarioDayComesFromTheDatabase(day: string) {
  console.log(`\n▸ The day belongs to the database — no caller passes one and none can`)
  await resetTo(day, 0)
  const answer = await createSupabaseTranslationBudget(clients[0], 1000).reserve(7)
  const second = await createSupabaseTranslationBudget(clients[1], 1000).reserve(3)
  const utcNow = new Date().toISOString().slice(0, 10)
  check(
    'the decision carries the UTC day, as YYYY-MM-DD',
    'NFR21',
    /^\d{4}-\d{2}-\d{2}$/.test(answer.day),
    `day = ${answer.day}`,
  )
  check(
    "the database's day agrees with this machine's UTC day",
    'NFR21',
    answer.day === utcNow,
    `database = ${answer.day}, this machine (UTC) = ${utcNow}` +
      (answer.day === utcNow ? '' : ' — expected within a second of midnight UTC, otherwise a real clock disagreement'),
  )
  check(
    'both reservations landed on that one day, and it accumulated',
    'NFR21',
    second.day === answer.day && (await storedTotal(answer.day)) === 10,
    `second decision day = ${second.day}; characters_used for ${answer.day} = ${await storedTotal(answer.day)} (expected 10)`,
  )
}

/**
 * Durable and SHARED — the half of NFR21 that an in-memory counter could never satisfy:
 * two separately-constructed budgets, exactly as two Cloud Run instances would build
 * them, must draw down ONE counter rather than getting one each.
 */
async function scenarioSharedAcrossInstances(day: string, budget: number) {
  console.log(`\n▸ Two independently-built budgets (two "instances") share ONE counter`)
  await resetTo(day, 0)
  const instanceA = createSupabaseTranslationBudget(
    createSupabaseClient(SUPABASE_URL!, SUPABASE_SECRET_KEY!),
    budget,
  )
  const instanceB = createSupabaseTranslationBudget(
    createSupabaseClient(SUPABASE_URL!, SUPABASE_SECRET_KEY!),
    budget,
  )
  const a = await instanceA.reserve(budget - 1)
  const b = await instanceB.reserve(2)
  const c = await instanceB.reserve(1)
  check(
    "the second instance sees the first instance's spend, not a fresh budget",
    'NFR21',
    a.granted && !b.granted && c.granted,
    `A(${budget - 1}) granted=${a.granted}; B(2) granted=${b.granted}; B(1) granted=${c.granted} — B must be refused the 2 and allowed the 1`,
  )
  check(
    'the counter is one number in one row, not one per process',
    'NFR21',
    (await storedTotal(day)) === budget,
    `characters_used = ${await storedTotal(day)} (budget ${budget})`,
  )
}

// ── main ───────────────────────────────────────────────────────────────────
async function main() {
  console.log(`Translation-budget atomicity probe (DD-36)`)
  console.log(`Project: ${SUPABASE_URL}\n`)

  const day = await dbToday()
  console.log(`The database's UTC day is ${day}. Only that one row is touched, and it is deleted at the end.`)
  console.log(`Backend default budget (for reference only): ${DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET} characters/day.\n`)

  try {
    // First prove the race is reachable AT ALL on this machine, then prove it is closed.
    await scenarioNegativeControl(day, 1000, 100)

    // A small budget first: the same code path, and it makes the race window obvious if
    // it ever regresses.
    await scenarioEdgeRace(day, 1000, 100, 'Edge race, small budget')
    // Then the same criterion at the real configured budget, with a request the size of
    // the Zod input cap — the largest a single call can ever be.
    await scenarioEdgeRace(
      day,
      DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET,
      1000,
      'Edge race, the real default budget',
    )

    await scenarioPartialRoom(day, 1000, 100, 3)
    await scenarioRefusalWritesNothing(day, 500)
    await scenarioBiggerThanTheWholeBudget(day)
    await scenarioNonPositiveReservation(day, 100)
    await scenarioZeroAgainstTheKillSwitch(day)
    await scenarioKillSwitch(day)
    await scenarioDayComesFromTheDatabase(day)
    await scenarioSharedAcrossInstances(day, 50)
  } finally {
    console.log('\nCleaning up…')
    const del = await admin.from(USAGE_TABLE).delete().eq('usage_date', day)
    if (del.error) console.error(`  translation_usage: ${del.error.message}`)
    const leftover = await admin
      .from(USAGE_TABLE)
      .select('usage_date', { count: 'exact', head: true })
      .eq('usage_date', day)
    console.log(`  leftover usage rows for ${day}: ${leftover.count ?? 0}`)
  }

  const failed = checks.filter((c) => !c.ok)
  console.log(`\n${'='.repeat(76)}`)
  console.log(`${checks.length - failed.length}/${checks.length} checks passed`)
  if (failed.length) {
    console.log(`\nFAILED:`)
    for (const f of failed) console.log(`  [${f.criterion}] ${f.name}\n      ${f.detail}`)
  }
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error('\nPROBE ABORTED:', e)
  process.exit(3)
})
