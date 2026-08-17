// DW-44 / C5 — what the migration file itself must be true of.
//
// C5 says the new state lands as a repository migration in `supabase/migrations/`
// (the source of truth, not a hand-edit of the live database) and that it is safe
// to apply to a database that already holds rows. Neither half is a statement
// about running code, so neither can be checked by running code: these tests read
// the file as text and assert properties of it. That is the same treatment
// `cards-limit-enforcement.test.ts` gives migration 011, and the reason is DW-61 —
// DDL that went live without a committed file, and for weeks nothing said so.
//
// NOTHING HERE EXECUTES SQL. There is no database in this suite, dev or otherwise.
//
// The properties, and why each one is a property a person would feel:
//
//   - The file exists, under the name the design named. If it does not, a fresh
//     environment cannot be rebuilt and the deploy has nothing to apply.
//   - The new column carries NO `default now()`. A default would stamp every
//     existing row with the instant of the DDL, and the guard is `stored < incoming`
//     — so every account on the platform would silently refuse every webhook that
//     was read a moment earlier, and subscriptions would stop updating for people
//     who did nothing wrong. `null` is the value that means "never synced", which
//     is what makes the first event for an existing account win.
//   - Nothing is dropped, truncated or made NOT NULL. Those are the ways an
//     additive migration stops being additive on a populated database.
//   - The function is SECURITY INVOKER with a pinned search_path, EXECUTE granted
//     to `service_role` and to nobody else, and the journal table has row-level
//     security on. That posture is the repository's standing convention (migration
//     010's `apply_card_review`, migration 012's `translation_usage`), and it is
//     what keeps a webhook-owned write path from becoming a way into anyone's row.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../../supabase/migrations/', import.meta.url))

// The exact name the design settled on (batch journal, item 3's public interface).
const MIGRATION_NAME = '20260812090000_stripe_event_ordering.sql'

/**
 * Comment-stripped, line-ending-normalised SQL, so header prose can neither
 * satisfy nor break a check. Deliberately the same shape as the stripper in
 * `cards-limit-enforcement.test.ts`, including the `[^\n]*` rather than `.*`:
 * on a CRLF checkout `.` never matches `\r`, so the naive spelling leaves whole
 * comments in what the checks then treat as executable SQL.
 */
function sqlWithoutComments(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/--[^\n]*$/, ''))
    .join('\n')
}

function findMigration(): { name: string; text: string } | null {
  if (!existsSync(MIGRATIONS_DIR)) return null
  const name =
    readdirSync(MIGRATIONS_DIR).find((f) => f === MIGRATION_NAME) ??
    readdirSync(MIGRATIONS_DIR).find((f) => /stripe.*event.*order/i.test(f))
  if (!name) return null
  return { name, text: readFileSync(MIGRATIONS_DIR + name, 'utf8').replace(/\r\n?/g, '\n') }
}

function migrationSql(): string {
  const found = findMigration()
  if (!found) {
    throw new Error(
      `no migration for the Stripe event ordering state in supabase/migrations/ — expected ${MIGRATION_NAME}`,
    )
  }
  return sqlWithoutComments(found.text)
}

/** Executable statements, semicolon-separated, whitespace-collapsed. */
function statements(): string[] {
  return migrationSql()
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean)
}

describe('C5: the new state ships as a committed migration, so a fresh environment can be rebuilt', () => {
  it('the migration file exists, under the name the design named', () => {
    const found = findMigration()
    expect(found, `expected supabase/migrations/${MIGRATION_NAME}`).not.toBeNull()
    expect(found!.name).toBe(MIGRATION_NAME)
  })

  it('it adds the moment-we-read column to profiles', () => {
    expect(migrationSql()).toMatch(
      /alter\s+table\s+(if\s+exists\s+)?(public\.)?profiles[\s\S]*?add\s+column\s+(if\s+not\s+exists\s+)?subscription_synced_at/i,
    )
  })

  it('it creates the processed-events journal, keyed by the Stripe event id', () => {
    const sql = migrationSql()
    expect(sql).toMatch(/create\s+table\s+(if\s+not\s+exists\s+)?(public\.)?stripe_processed_events/i)
    expect(sql).toMatch(/event_id[\s\S]*?primary\s+key/i)
  })

  it('it creates the conditional-write function the repository calls', () => {
    expect(migrationSql()).toMatch(
      /create\s+(or\s+replace\s+)?function\s+(public\.)?apply_subscription_status/i,
    )
  })

  it('the header says the deploy order — this migration before the backend that calls it', () => {
    const found = findMigration()
    expect(found).not.toBeNull()
    const header = found!.text.split('\n').filter((l) => /^\s*--/.test(l)).join('\n').toLowerCase()
    expect(header).toMatch(/before/)
    expect(header).toMatch(/backend/)
  })
})

describe('C5: it is safe to apply to a database that already holds real accounts', () => {
  it('the new column has NO default — a default would back-date every existing account and freeze its subscription updates', () => {
    const addColumn = statements().filter((s) => /add\s+column/.test(s) && /subscription_synced_at/.test(s))
    expect(addColumn.length, 'no "add column subscription_synced_at" statement found').toBeGreaterThan(0)
    for (const stmt of addColumn) {
      expect(stmt, `the column is added with a default: ${stmt}`).not.toMatch(/\bdefault\b/)
    }
  })

  it('the new column is nullable — null is what "never synced" means, and it is what lets the first event win', () => {
    const addColumn = statements().filter((s) => /add\s+column/.test(s) && /subscription_synced_at/.test(s))
    for (const stmt of addColumn) {
      expect(stmt, `the column is added NOT NULL: ${stmt}`).not.toMatch(/not\s+null/)
    }
  })

  it('nothing existing is dropped, truncated or deleted', () => {
    const sql = migrationSql().toLowerCase()
    for (const forbidden of ['drop table', 'drop column', 'truncate', 'delete from', 'drop function public.apply_card_review']) {
      expect(sql, `the migration contains "${forbidden}"`).not.toContain(forbidden)
    }
  })

  it('no existing column is retro-fitted with NOT NULL, which would fail on rows that already exist', () => {
    for (const stmt of statements()) {
      expect(stmt, `an alter-column set not null: ${stmt}`).not.toMatch(/alter\s+column[\s\S]*set\s+not\s+null/)
    }
  })

  it('re-running it is harmless (if not exists / or replace), because a redeploy applies whatever a target has not seen', () => {
    const sql = migrationSql()
    expect(sql).toMatch(/create\s+table\s+if\s+not\s+exists/i)
    expect(sql).toMatch(/create\s+or\s+replace\s+function/i)
  })
})

describe('C1: the comparison that drops a stale write lives in the database, in one statement', () => {
  it('the function updates only when the stored stamp is null or strictly older than the incoming one', () => {
    const sql = migrationSql().replace(/\s+/g, ' ').toLowerCase()
    // The column may be reached through a table ALIAS — the shipped migration writes
    // `p.subscription_synced_at is null or p.subscription_synced_at < p_synced_at`.
    // What has to be true is the SHAPE of the comparison; how the table is spelled on
    // the way to the column is not something this test has any business pinning, and
    // the first version of this pattern allowed `profiles.` but not `p.` — it was
    // asserting a house style nobody had agreed, dressed up as a correctness check.
    expect(sql).toMatch(
      /(?:[a-z_][a-z_0-9]*\.)?subscription_synced_at\s+is\s+null\s+or\s+(?:[a-z_][a-z_0-9]*\.)?subscription_synced_at\s*<\s*p_synced_at/,
    )
  })

  it('the comparison is a strict `<` — a `<=` would restore last-writer-wins, which is the defect itself', () => {
    const sql = migrationSql().replace(/\s+/g, ' ').toLowerCase()
    expect(sql, 'the guard uses <= (or >=), so an equal stamp still overwrites').not.toMatch(
      /subscription_synced_at\s*<=\s*p_synced_at/,
    )
  })

  it('nothing in the function reads the event timestamp Stripe put on the event', () => {
    // DD-42 dismantles C3's tie by not ordering on `event.created` at all. If the
    // word turns up in the SQL, something started to.
    expect(migrationSql().toLowerCase()).not.toContain('event_created')
    expect(migrationSql().toLowerCase()).not.toContain('p_event_created')
  })
})

describe('C6 / posture: the webhook-owned write path is not a way into anyone else’s row', () => {
  it('the function runs as its caller, never as its owner', () => {
    expect(migrationSql()).toMatch(/security\s+invoker/i)
    expect(migrationSql()).not.toMatch(/security\s+definer/i)
  })

  it('its search_path is pinned, so no shadowing schema can be slipped underneath it', () => {
    expect(migrationSql()).toMatch(/set\s+search_path\s*=\s*''/i)
  })

  it('only the backend’s service role may execute it', () => {
    const sql = migrationSql().toLowerCase()
    expect(sql).toMatch(/grant\s+execute\s+on\s+function\s+[\s\S]*?to\s+service_role/)
    expect(sql).toMatch(/revoke\s+all\s+on\s+function\s+[\s\S]*?from\s+public\s*,\s*anon\s*,\s*authenticated/)
  })

  it('no execute grant reaches anon or authenticated', () => {
    for (const stmt of statements()) {
      if (!/grant\s+execute/.test(stmt)) continue
      // Read the GRANTEES — everything after the final `to` — and judge only those.
      // The first version matched the whole statement, which meant the `public.` in
      // `public.apply_subscription_status` failed it: that word is the SCHEMA
      // qualifier, not a role, so the test was reporting a privilege problem that
      // did not exist while being blind to whether the grantee was right at all.
      const grantees = stmt.match(/\bto\s+([a-z_0-9, ]+)$/)?.[1]?.trim() ?? ''
      expect(grantees, `could not read the grantee list from: ${stmt}`).not.toBe('')
      expect(grantees, `an execute grant reaches a client role: ${stmt}`).not.toMatch(
        /\b(anon|authenticated|public)\b/,
      )
      expect(grantees, `the grant does not go to service_role: ${stmt}`).toContain('service_role')
    }
  })

  it('the journal table has row-level security on, like every other backend-owned table here', () => {
    // Convention, not invention: `public.translation_usage` (migration 012) and
    // `public.translations` do exactly this — no policy is defined, so anon and
    // authenticated read nothing, and the backend reaches it as service_role.
    // Recorded as this test author's reading: C5/C6 do not spell it out in words.
    expect(migrationSql()).toMatch(
      /alter\s+table\s+(public\.)?stripe_processed_events\s+enable\s+row\s+level\s+security/i,
    )
  })
})
