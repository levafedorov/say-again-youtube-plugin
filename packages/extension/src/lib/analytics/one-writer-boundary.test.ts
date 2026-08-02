import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

// AC A1.11 as a boundary, not as a habit.
//
// `single-writer.test.ts` proves that `track()` does the right thing in each context. It
// cannot prove that nobody goes AROUND `track()` — and that is the failure this criterion
// was written against, because item A2 wires eleven call sites into content scripts and
// `analytics-queue-repository` exports a perfectly inviting `append`. One import in one
// Vue container and the queue has two writers again, with no test red anywhere: the
// symptom is a page's stale whole-array write resurrecting up to fifty already-sent
// events, which shows up as a duplicate spike in a vendor dashboard days later.
//
// So the boundary is checked directly, by reading the source. This is a fitness function
// rather than a unit test: it asserts a fact about the shape of the codebase. When it
// fails, the message names the offending file, and the fix is either to route that call
// site through `track()` or — if there is a real reason for a second writer — to change
// DD-32 and this list together, deliberately.
//
// (An import-boundary lint rule would be the conventional home for this. The project runs
// no ESLint, so a test is where such a rule can live at all.)

const SRC = join(process.cwd(), 'src')

/** Every non-test source file under src/, whatever its extension. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      sourceFiles(full, out)
    } else if (!/\.test\.ts$/.test(entry) && /\.(ts|vue|mts)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

/** Which source files mention a module by name — an import of it, in practice. */
function importersOf(moduleName: string): string[] {
  return sourceFiles(SRC)
    .filter((file) => !file.endsWith(`${moduleName}.ts`))
    .filter((file) => readFileSync(file, 'utf8').includes(moduleName))
    .map((file) => relative(SRC, file).split(sep).join('/'))
    .sort()
}

describe('only the worker reaches the analytics records (AC A1.11)', () => {
  it('the QUEUE is imported by the seam and the worker, and by nothing else', () => {
    // `track.ts` is the seam — it appends when it is running IN the worker and sends a
    // message otherwise. `background.ts` is the worker itself, wiring the drain.
    // A content-script container, a Pinia store or a Vue component appearing in this list
    // is the defect: it means an event can reach the queue without passing the one door.
    expect(importersOf('analytics-queue-repository')).toEqual([
      'entrypoints/background.ts',
      'lib/analytics/track.ts',
    ])
  })

  it('the SESSION WINDOW is read and written only through the seam', () => {
    // The read-modify-write behind `session_started` is indivisible only because one
    // context performs it. A second caller brings back the two-tabs race that moving this
    // into the worker removed.
    expect(importersOf('analytics-session-repository')).toEqual(['lib/analytics/track.ts'])
  })

  it('the INSTALL IDENTITY is read by the worker only', () => {
    // The install id is attached once per REQUEST by the drain and never stored on an
    // event; `getInstalledAt` is reached only while building `session_started`, which now
    // happens in the worker. No page context may appear here.
    expect(importersOf('install-id-repository')).toEqual([
      'entrypoints/background.ts',
      'lib/analytics/track.ts',
    ])
  })
})
