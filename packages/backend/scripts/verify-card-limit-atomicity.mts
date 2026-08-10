/**
 * DW-50 / DD-28 — the concurrency proof for the card limit.
 *
 * ===========================================================================
 * HOW TO RUN
 *
 *   cd packages/backend
 *   pnpm exec tsx --env-file=.env scripts/verify-card-limit-atomicity.mts
 *
 * The `cd` is load-bearing. `--env-file` is resolved by node against the SHELL'S
 * working directory, not against the package `--filter` selected, so the
 * `pnpm --filter … exec` spelling run from the repository root dies with
 * `node: .env: not found` — in both PowerShell and Bash, and the message does not
 * point at its own cause (DW-128).
 *
 * It needs REAL dev credentials — `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from
 * `packages/backend/.env` — and it needs the two functions from
 * `supabase/migrations/*_cards_within_limit_fns.sql` to be applied to that project.
 * It is DELIBERATELY NOT part of `pnpm --filter @say-again/backend test`: that suite is
 * hermetic and offline, and must stay that way. This file is not named `*.test.ts` for
 * exactly that reason.
 *
 * It creates its OWN throwaway auth user and its OWN video rows (all namespaced with a
 * random run id) and deletes every one of them in a `finally`. It never reads, writes or
 * deletes anything that was already there. It must never be pointed at production.
 * ===========================================================================
 *
 * WHY THIS FILE EXISTS AT ALL.
 *
 * DD-28's per-user transaction lock is a claim about SIMULTANEITY: that N callers
 * arriving at the same instant cannot all pass the same check. A mocked repository cannot prove that — it can
 * only prove that the service calls a member. The old count-then-insert code would pass
 * every mock-level test in the suite and still let ten parallel saves through, which is
 * precisely how DW-50 came to be written. So this runs N genuinely parallel HTTP calls,
 * from N independent supabase-js clients, against the real database, and counts rows.
 *
 * It also carries the one assertion the service suite could not keep when the decision
 * moved into SQL: that a REFUSAL WRITES NOTHING — not the card, and not the `videos` row
 * the card would have needed (DD-28: "Inside the function the two are one transaction and
 * a refusal writes nothing at all").
 *
 * Everything below is written against the published interface only
 * (`createWithinLimit` / `bulkCreateWithinLimit`, DEV_RULES §13.6) — the SQL body and the
 * repository body were not read.
 */
import { randomBytes } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseCardsRepository } from '../src/providers/cards-repository.js'
import { createSupabaseClient } from '../src/providers/supabase.js'
import { FREE_CARD_LIMIT, type Card } from '@say-again/shared'

// ── environment ────────────────────────────────────────────────────────────
const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error(
    'Missing SUPABASE_URL / SUPABASE_SECRET_KEY.\n' +
      'Run with:  cd packages/backend  &&  pnpm exec tsx --env-file=.env scripts/verify-card-limit-atomicity.mts\n' +
      '(The `cd` matters: --env-file resolves against the shell\'s directory, not the filtered package.)',
  )
  process.exit(2)
}
if (/orjlvnxrtpmpnzklhkcf/.test(SUPABASE_URL)) {
  console.error('REFUSING TO RUN: that is the PRODUCTION Supabase project. Dev only.')
  process.exit(2)
}

/** Hex, because it doubles as the first block of every card uuid this run creates. */
const RUN = randomBytes(4).toString('hex')
const PARALLEL = 10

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
const repos = clients.map((c) => createSupabaseCardsRepository(c))

// ── fixtures ───────────────────────────────────────────────────────────────
const SEED_VIDEO = `zz-${RUN}-seed`

function uuid(n: number): string {
  return `${RUN}-0000-4000-8000-${String(n).padStart(12, '0')}`
}

function card(n: number, over: Partial<Card> = {}): Card {
  return {
    id: uuid(n),
    platform: 'youtube',
    video_id: SEED_VIDEO,
    video_title: 'atomicity probe',
    video_url: `https://www.youtube.com/watch?v=${SEED_VIDEO}`,
    phrase_text: `phrase ${n}`,
    timestamp_seconds: n,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, n % 60)).toISOString(),
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
    ...over,
  }
}

let userId = ''

async function upsertVideo(videoId: string) {
  const { error } = await admin
    .from('videos')
    .upsert(
      { platform: 'youtube', video_id: videoId, url: `https://www.youtube.com/watch?v=${videoId}`, title: 'probe' },
      { onConflict: 'platform,video_id' },
    )
  if (error) throw new Error(`seed video: ${error.message}`)
}

/** Wipe this user's cards and seed exactly `n` of them, bypassing the code under test. */
async function resetTo(n: number) {
  const del = await admin.from('cards').delete().eq('user_id', userId)
  if (del.error) throw new Error(`reset delete: ${del.error.message}`)
  if (n === 0) return
  const rows = Array.from({ length: n }, (_, i) => ({
    id: uuid(900000 + i),
    user_id: userId,
    platform: 'youtube',
    video_id: SEED_VIDEO,
    phrase_text: `seeded ${i}`,
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
    timestamp_seconds: 900000 + i,
    created_at: new Date(Date.UTC(2025, 0, 1)).toISOString(),
  }))
  const { error } = await admin.from('cards').insert(rows)
  if (error) throw new Error(`seed cards: ${error.message}`)
}

async function countCards(): Promise<number> {
  const { count, error } = await admin
    .from('cards')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
  if (error) throw new Error(`count: ${error.message}`)
  return count ?? 0
}

async function cardExists(id: string): Promise<boolean> {
  const { data, error } = await admin.from('cards').select('id').eq('id', id).maybeSingle()
  if (error) throw new Error(`cardExists: ${error.message}`)
  return data !== null
}

async function videoExists(videoId: string): Promise<boolean> {
  const { data, error } = await admin
    .from('videos')
    .select('video_id')
    .eq('platform', 'youtube')
    .eq('video_id', videoId)
    .maybeSingle()
  if (error) throw new Error(`videoExists: ${error.message}`)
  return data !== null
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
  await Promise.all(repos.map((r) => r.listByUser(userId)))
}

// ── scenarios ──────────────────────────────────────────────────────────────

/**
 * NEGATIVE CONTROL — this is the one scenario that must NOT hold.
 *
 * Everything else here is a green light, and a green light means nothing if the race
 * cannot be lost in the first place. Ten answers prove atomicity only if ten callers
 * that DIDN'T serialise would visibly break the cap on this same machine, against this
 * same project, at this same parallelism. So this scenario reproduces the shape DW-50
 * described — read the count, then insert, with nothing holding the gap — and asserts
 * that it OVERSHOOTS. If it ever stops overshooting, the probe above has gone blind and
 * its passes must not be believed: report the run as inconclusive, not as proof.
 */
async function scenarioNegativeControl(limit: number) {
  console.log(`\n▸ Negative control: the OLD count-then-insert shape must lose this race`)
  await resetTo(limit - 1)
  await warmUp()
  const { results, maxInFlight } = await inParallel(
    clients.map((client, i) => async () => {
      const { count } = await client
        .from('cards')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
      if ((count ?? 0) >= limit) return 'limit_reached' as const
      const { error } = await client.from('cards').insert({
        id: uuid(50000 + i),
        user_id: userId,
        platform: 'youtube',
        video_id: SEED_VIDEO,
        phrase_text: `control ${i}`,
        translation: null,
        translation_status: 'pending',
        translation_lang: null,
        timestamp_seconds: 50000 + i,
        created_at: new Date().toISOString(),
      })
      return error ? ('limit_reached' as const) : ('stored' as const)
    }),
  )
  const stored = results.filter((r) => r === 'stored').length
  const final = await countCards()
  check(
    'count-then-insert DOES overshoot at this parallelism — so the probe above has teeth',
    'control',
    stored > 1 && final > limit,
    `${stored} of ${PARALLEL} got through (max ${maxInFlight} in flight); account ended at ${final} against a limit of ${limit}` +
      (stored > 1 ? '' : ' — THE RACE DID NOT REPRODUCE, treat every pass above as UNPROVEN'),
  )
}

async function scenarioSingleCreateRace(limit: number, label: string) {
  console.log(`\n▸ ${label}: ${PARALLEL} simultaneous POST /cards from an account at ${limit - 1}/${limit}`)
  await resetTo(limit - 1)
  await warmUp()
  const cards = Array.from({ length: PARALLEL }, (_, i) => card(i + 1))
  const { results, maxInFlight } = await inParallel(
    cards.map((c, i) => () => repos[i].createWithinLimit(userId, c, limit)),
  )
  const stored = results.filter((r) => r === 'stored').length
  const refused = results.filter((r) => r === 'limit_reached').length
  const final = await countCards()
  check(
    `exactly one of ${PARALLEL} simultaneous saves is stored, the rest are refused`,
    'DD-28',
    stored === 1 && refused === PARALLEL - 1,
    `stored=${stored} limit_reached=${refused} (max ${maxInFlight} calls in flight at once)`,
  )
  check(
    `the account never exceeds its limit of ${limit}`,
    'DD-28',
    final === limit,
    `cards in the database afterwards = ${final} (limit ${limit})`,
  )
}

async function scenarioRefusalWritesNothing(limit: number) {
  console.log(`\n▸ A refusal must write NOTHING — not the card, not the videos row`)
  await resetTo(limit)
  const freshVideo = `zz-${RUN}-refused`
  const doomed = card(4242, {
    video_id: freshVideo,
    video_url: `https://www.youtube.com/watch?v=${freshVideo}`,
  })
  const answer = await repos[0].createWithinLimit(userId, doomed, limit)
  const cardWritten = await cardExists(doomed.id)
  const videoWritten = await videoExists(freshVideo)
  check('a save at the cap is refused', 'DD-28', answer === 'limit_reached', `answer = ${answer}`)
  check('the refused card is not in the database', 'DD-28', !cardWritten, `card row present = ${cardWritten}`)
  check(
    'the refused card left no videos row behind either (one transaction, DD-28)',
    'DD-28',
    !videoWritten,
    `videos row for ${freshVideo} present = ${videoWritten}`,
  )
  check(
    'the stored count is untouched by the refusal',
    'DD-28',
    (await countCards()) === limit,
    `cards = ${await countCards()}`,
  )
}

async function scenarioIdempotentResave(limit: number) {
  console.log(`\n▸ At exactly the cap, re-saving a card the account already owns must still be stored`)
  await resetTo(limit)
  const owned = uuid(900000) // one of the seeded rows
  const resave: Card = {
    id: owned,
    platform: 'youtube',
    video_id: SEED_VIDEO,
    video_title: 'atomicity probe',
    video_url: `https://www.youtube.com/watch?v=${SEED_VIDEO}`,
    phrase_text: 'seeded 0',
    timestamp_seconds: 900000,
    created_at: new Date(Date.UTC(2025, 0, 1)).toISOString(),
    translation: 'the translation arrived later',
    translation_status: 'done',
    translation_lang: 'ru',
  }
  const answer = await repos[0].createWithinLimit(userId, resave, limit)
  const { data } = await admin.from('cards').select('translation, translation_status').eq('id', owned).maybeSingle()
  const after = await countCards()
  check(
    'a re-save of an already-owned card at the cap is stored, not refused',
    'DD-28',
    answer === 'stored',
    `answer = ${answer}`,
  )
  check(
    'the re-save updated the card rather than adding one',
    'DD-28',
    after === limit && data?.translation === 'the translation arrived later' && data?.translation_status === 'done',
    `cards = ${after} (limit ${limit}), translation = ${JSON.stringify(data?.translation)}, status = ${data?.translation_status}`,
  )
}

async function scenarioDw5GapUnchanged(limit: number) {
  console.log(`\n▸ DW-5's narrower gap must stay exactly as wide as it was — neither closed nor widened`)
  await resetTo(limit)
  const sameKeyNewId = card(7777, {
    id: uuid(7777),
    phrase_text: 'seeded 0',
    timestamp_seconds: 900000,
  })
  const answer = await repos[0].createWithinLimit(userId, sameKeyNewId, limit)
  const written = await cardExists(sameKeyNewId.id)
  check(
    'same phrase under a DIFFERENT id, at the cap, is still refused (DW-5, deliberately unchanged)',
    'DD-28',
    answer === 'limit_reached',
    `answer = ${answer} — DW-5 says this stays a 403; a "stored" here means the gap was CLOSED (report it, do not celebrate it)`,
  )
  check('and that refusal wrote nothing', 'DD-28', !written, `card row present = ${written}`)
}

async function scenarioBulkAtCap(limit: number) {
  console.log(`\n▸ Bulk: 3 simultaneous uploads into an account that is already at ${limit}`)
  await resetTo(limit)
  await warmUp()
  const batches = [0, 1, 2].map((b) => Array.from({ length: 5 }, (_, i) => card(10000 + b * 100 + i)))
  const { results, maxInFlight } = await inParallel(
    batches.map((cards, i) => () => repos[i].bulkCreateWithinLimit(userId, cards, limit)),
  )
  const final = await countCards()
  check(
    'concurrent bulk uploads into a full account store nothing',
    'DD-28',
    results.every((n) => n === 0),
    `stored per upload = [${results.join(', ')}] (max ${maxInFlight} in flight)`,
  )
  check('the account is still at the cap', 'DD-28', final === limit, `cards = ${final} (limit ${limit})`)
}

async function scenarioBulkRace(limit: number, freeSlots: number) {
  console.log(`\n▸ Bulk: 3 simultaneous uploads of 5 cards each into ${freeSlots} free slot(s)`)
  await resetTo(limit - freeSlots)
  await warmUp()
  const batches = [0, 1, 2].map((b) => Array.from({ length: 5 }, (_, i) => card(20000 + b * 100 + i)))
  const { results, maxInFlight } = await inParallel(
    batches.map((cards, i) => () => repos[i].bulkCreateWithinLimit(userId, cards, limit)),
  )
  const total = results.reduce((a, b) => a + b, 0)
  const final = await countCards()
  check(
    'concurrent bulk uploads together store no more than the remaining slots',
    'DD-28',
    total === freeSlots,
    `15 cards offered across 3 uploads, ${freeSlots} slot(s) free → stored [${results.join(', ')}] = ${total} (max ${maxInFlight} in flight)`,
  )
  check('the account never exceeds its limit', 'DD-28', final === limit, `cards = ${final} (limit ${limit})`)
}

async function scenarioBulkKeepsThePrefix(limit: number, freeSlots: number) {
  console.log(`\n▸ Bulk: the database keeps the LONGEST PREFIX of the order the policy chose`)
  await resetTo(limit - freeSlots)
  const cards = Array.from({ length: 5 }, (_, i) => card(30000 + i))
  const stored = await repos[0].bulkCreateWithinLimit(userId, cards, limit)
  const kept = await Promise.all(cards.map((c) => cardExists(c.id)))
  const expected = cards.map((_, i) => i < freeSlots)
  check(
    'the surviving cards are the first ones in the array the caller ordered',
    'DD-28',
    stored === freeSlots && JSON.stringify(kept) === JSON.stringify(expected),
    `returned ${stored}; kept flags = [${kept.join(', ')}], expected [${expected.join(', ')}]`,
  )
}

async function scenarioProUnlimited(limit: number) {
  console.log(`\n▸ A pro account (card_limit = null) is never counted and never limited`)
  await resetTo(limit)
  await warmUp()
  const cards = Array.from({ length: PARALLEL }, (_, i) => card(40000 + i))
  const { results, maxInFlight } = await inParallel(
    cards.map((c, i) => () => repos[i].createWithinLimit(userId, c, null)),
  )
  const final = await countCards()
  check(
    'all simultaneous pro saves are stored, none refused',
    'DD-28',
    results.every((r) => r === 'stored'),
    `answers = ${results.filter((r) => r === 'stored').length} stored / ${results.filter((r) => r === 'limit_reached').length} refused (max ${maxInFlight} in flight)`,
  )
  check(
    'a pro account passes the old free cap without being stopped',
    'DD-28',
    final === limit + PARALLEL,
    `cards = ${final}, above the free limit of ${limit}`,
  )
}

// ── main ───────────────────────────────────────────────────────────────────
async function main() {
  console.log(`Card-limit atomicity probe — run id ${RUN}`)
  console.log(`Project: ${SUPABASE_URL}\n`)

  const created = await admin.auth.admin.createUser({
    email: `card-limit-probe-${RUN}@example.invalid`,
    password: `probe-${RUN}-${Math.random().toString(36).slice(2)}`,
    email_confirm: true,
  })
  if (created.error || !created.data.user) throw new Error(`create user: ${created.error?.message}`)
  userId = created.data.user.id
  console.log(`Throwaway user ${userId} created — it and everything it owns is deleted at the end.`)

  try {
    await upsertVideo(SEED_VIDEO)

    // First prove the race is reachable AT ALL on this machine, then prove it is closed.
    await scenarioNegativeControl(FREE_CARD_LIMIT)

    // A small limit first: the same code path, a hundred rows cheaper, and it makes the
    // race window obvious if it ever regresses.
    await scenarioSingleCreateRace(5, 'Single create race, small limit')
    // Then the literal criterion, at the real free-tier cap.
    await scenarioSingleCreateRace(FREE_CARD_LIMIT, `Single create race, the real cap`)

    await scenarioRefusalWritesNothing(FREE_CARD_LIMIT)
    await scenarioIdempotentResave(FREE_CARD_LIMIT)
    await scenarioDw5GapUnchanged(FREE_CARD_LIMIT)
    await scenarioBulkAtCap(FREE_CARD_LIMIT)
    await scenarioBulkRace(FREE_CARD_LIMIT, 3)
    await scenarioBulkRace(FREE_CARD_LIMIT, 1)
    await scenarioBulkKeepsThePrefix(FREE_CARD_LIMIT, 2)
    await scenarioProUnlimited(FREE_CARD_LIMIT)
  } finally {
    console.log('\nCleaning up…')
    const delCards = await admin.from('cards').delete().eq('user_id', userId)
    if (delCards.error) console.error(`  cards: ${delCards.error.message}`)
    const delVideos = await admin.from('videos').delete().like('video_id', `zz-${RUN}-%`)
    if (delVideos.error) console.error(`  videos: ${delVideos.error.message}`)
    const delUser = await admin.auth.admin.deleteUser(userId)
    if (delUser.error) console.error(`  user: ${delUser.error.message}`)
    const leftover = await admin.from('cards').select('id', { count: 'exact', head: true }).eq('user_id', userId)
    console.log(`  leftover cards for the probe user: ${leftover.count ?? 0}`)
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
