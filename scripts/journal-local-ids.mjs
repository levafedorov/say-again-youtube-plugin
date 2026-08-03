// Journal-local acceptance ids that would outlive their journal — the scan behind
// `batches.mjs finish` (DEV_RULES §12.1, §13.12).
//
// A batch writes its acceptance criteria into `batch-journal.md` under ids of the shape
// `AC` + space + an item prefix (letters and a number, such as the first item of batch A)
// + a dot + a number. Tracks then cite them in comments and test names, correctly and
// diligently, because while the batch is open that is where the criteria genuinely live.
// Then `batches finish` DELETES the journal, and every one of those citations points at
// nothing.
//
// NOTE ON THIS FILE'S OWN TEXT: the ids are DESCRIBED above and never written out, because
// this file is inside the tree the scan walks and a worked example in a comment would make
// the guard refuse every close-out on the strength of its own documentation. That is not a
// hypothetical — the first run of this guard reported exactly that, from this very comment.
// `guard-git.test.mjs` splits its own trigger word for the same reason.
//
// This has now happened twice. The toolbar-toggle batch left 43 of them, and they were found
// only because `batch/posthog-analytics` was having its own 219 repaired. The second batch
// even saw it coming and wrote a translation table into `e2e/COVERAGE.md` instead of
// repointing — which then rotted too, omitting two of the nine ids it was meant to explain.
// Documentation was tried; this is the mechanism.
//
// It lives in its own module so its test can call the real function against a real tree.
// `guard-git.test.mjs` records why that matters: its first version "passed" by exercising
// something the real path never did.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// An item prefix (letters), a number, a dot, a number — the shape a batch actually mints.
//
// It must NOT match the two forms that are legitimately everywhere:
//   * the permanent register ids, `AC-104` style in `docs/mvp/srs.md` §6 (hyphen, no space).
//   * story-local checks, `AC <story>.<n>` from DEV_RULES §5 — digits only, no letter.
// Both appear hundreds of times, so a pattern that caught either would refuse every
// `finish` from the day it landed — the §12.1 failure this guard is trying not to repeat.
export const JOURNAL_LOCAL_ID = /\bAC [A-Z]+\d+\.\d+/;

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.output', '.wxt', 'dist', 'test-results', 'coverage',
]);

// Read everything textual. A denylist rather than an allowlist on purpose: a guard that
// exists to find ALL of them must not be defeated by a citation in a file extension nobody
// thought of.
const BINARY = /\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf|eot|otf|mp4|webm|mov|mp3|wav|zip|gz|tgz|pdf|exe|dll|node|wasm)$/i;
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Every surviving journal-local id outside the journal itself.
 *
 * @param {string} root      directory to walk
 * @param {{exclude?: string[]}} opts  repo-relative paths to skip (the journal, normally)
 * @returns {{file: string, line: number, id: string}[]}
 */
export function findJournalLocalIds(root, { exclude = [] } = {}) {
  const skip = new Set(exclude.map((p) => p.replaceAll('\\', '/')));
  const hits = [];

  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      if (skip.has(relPath)) continue;

      let st;
      try { st = statSync(abs); } catch { continue; }   // a broken symlink is not a finding
      if (st.isDirectory()) { walk(abs, relPath); continue; }
      if (BINARY.test(name) || st.size > MAX_BYTES) continue;

      let text;
      try { text = readFileSync(abs, 'utf8'); } catch { continue; }
      if (!JOURNAL_LOCAL_ID.test(text)) continue;       // cheap reject before splitting

      text.split(/\r?\n/).forEach((line, i) => {
        for (const m of line.matchAll(new RegExp(JOURNAL_LOCAL_ID, 'g'))) {
          hits.push({ file: relPath, line: i + 1, id: m[0] });
        }
      });
    }
  };

  walk(root, '');
  return hits;
}
