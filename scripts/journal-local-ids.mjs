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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const JOURNAL_REL = '_bmad-output/implementation-artifacts/batch-journal.md';

// `AC`, then EITHER a space OR a hyphen, then an item prefix (letters), a number, a dot,
// and a number or a placeholder letter.
//
// WIDENED 2026-08-03, after the first version certified a clean tree that held 105 of these.
// It required a space, and older batches minted the hyphen form — the ids they left behind
// resolve to nothing at all, because the journals that defined them were deleted long ago.
// The separator is the only thing that varied, and it is not a thing the next batch will
// remember to check, so both are matched. The tail is `\w+` rather than `\d+` for the same
// reason: a criterion cited as a family (a placeholder letter after the dot) is a citation.
//
// It must NOT match the two forms that are legitimately everywhere:
//   * the permanent register ids, `AC-104` style in `docs/mvp/srs.md` §6 — DIGITS after the
//     separator, never a letter, which is exactly what tells the two apart.
//   * story-local checks, `AC <story>.<n>` from DEV_RULES §5 — digits only, no letter.
// Both appear hundreds of times, so a pattern that caught either would refuse every
// `finish` from the day it landed — the §12.1 failure this guard is trying not to repeat.
export const JOURNAL_LOCAL_ID = /\bAC[- ][A-Z]+\d+\.\w+/;

// The other half of a journal's private vocabulary: its ITEMS. A batch splits itself into
// numbered items under a letter, and tracks then refer to one by name with no `AC` anywhere
// in the sentence. Those names die with the journal exactly as the criteria do, and the
// first version of this guard could not see them at all. (Described rather than spelled out,
// for the reason given at the top of this file.)
// Case-insensitive on the word, because a sentence that starts with it capitalises it and
// the first version of this line missed four sites that way.
export const JOURNAL_ITEM = /\b[Ii]tem [A-Z]\d+\b/;

// STATED LIMIT, so nobody mistakes this for a proof: a bare item name with no `item` in
// front of it — "the half of B3", "has A2 regressed?" — is not matched and cannot be,
// because a two-character token like that is indistinguishable from ordinary prose without
// understanding the sentence. Those are caught by review, not here.

const PATTERNS = [JOURNAL_LOCAL_ID, JOURNAL_ITEM];

/** Every journal-local token in one string. */
const findAll = (s) =>
  PATTERNS.flatMap((re) => [...s.matchAll(new RegExp(re, 'g'))].map((m) => m[0]));

const tally = (xs) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());

// A comment that wraps puts the citation's two halves on different lines, with the second
// half behind a comment leader. Stripping it is what lets `... to save. AC` + `// A2.3 makes`
// be read as the citation it is — the form that walked straight past the first version.
const stripLeader = (s) => s.replace(/^[ \t]*(?:\/\/+|\*+|#|<!--)[ \t]*/, '');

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

      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const own = findAll(lines[i]);
        for (const id of own) hits.push({ file: relPath, line: i + 1, id });

        // Then the same line joined to the next, so a citation broken by a wrapped comment
        // is still one citation. Anything the join finds that neither line found on its own
        // is a split one, reported at the line it starts on.
        if (i + 1 >= lines.length) continue;
        const seen = tally([...own, ...findAll(lines[i + 1])]);
        for (const id of findAll(`${lines[i]} ${stripLeader(lines[i + 1])}`)) {
          const left = seen.get(id) ?? 0;
          if (left > 0) { seen.set(id, left - 1); continue; }
          hits.push({ file: relPath, line: i + 1, id, split: true });
        }
      }
    }
  };

  walk(root, '');
  return hits;
}

// Runnable on its own, so the answer can be checked without staging a close-out:
//
//   node scripts/journal-local-ids.mjs
//
// Exits 1 with a file:line list when anything survives, 0 when nothing does. `finish` calls
// the function above rather than this block; this exists so a person mid-batch can ask the
// question cheaply, which is the moment repointing is still easy.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const hits = findJournalLocalIds(ROOT, { exclude: [JOURNAL_REL] });
  for (const h of hits) {
    console.error(`  ${h.file}:${h.line}  ${h.id}${h.split ? '   (split across a line break)' : ''}`);
  }
  console.error(hits.length
    ? `\n${hits.length} journal-local reference(s) survive outside ${JOURNAL_REL}`
    : 'journal-local ids: none outside the journal');
  process.exit(hits.length ? 1 : 0);
}
