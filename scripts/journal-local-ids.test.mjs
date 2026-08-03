#!/usr/bin/env node
// Exercises the scan behind `batches.mjs finish` against real files on disk.
//
//   node scripts/journal-local-ids.test.mjs
//
// Why this file exists, in the same words as `guard-git.test.mjs`: a guard that is wrong is
// worse than no guard, because it blocks the normal path and teaches everyone to route
// around it. §12.1 records `guard-git.mjs` failing three times on its first real use, and
// its first test "passing" by exercising something the real path never did. So this one
// builds actual temp trees and calls the actual exported function — no re-implemented
// regex, no stubbed filesystem.
//
// The two negative cases carry the most weight. `AC-104` and the story-local `AC 10.1` form
// appear hundreds of times in this repo (the permanent register in `docs/mvp/srs.md` §6, and
// DEV_RULES §5's per-story checks), so a pattern that caught either would refuse EVERY
// close-out from the day it landed.
//
// Every journal-local id below is BUILT by `id()` rather than written out, for the same
// reason `guard-git.test.mjs` splits its own trigger word: this file lives inside the tree
// the scan walks, and spelling one out here would make the guard refuse on its own test.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findJournalLocalIds } from './journal-local-ids.mjs';

const JOURNAL_REL = '_bmad-output/implementation-artifacts/batch-journal.md';

/** `id('A1.2')` → the SPACE form, assembled so this file never contains one literally. */
const id = (s) => `AC ${s}`;
/** `hid('B3.1')` → the HYPHEN form older batches minted, and the one the first version
 *  of this guard walked straight past — 105 of them, in 15 files. */
const hid = (s) => `AC-${s}`;
/** `itm('A2')` → a journal ITEM name, the form that carries no `AC` anywhere. */
const itm = (s) => `item ${s}`;

/** Build a throwaway tree from a {relativePath: contents} map and scan it. */
function scan(files, opts = { exclude: [JOURNAL_REL] }) {
  const root = mkdtempSync(join(tmpdir(), 'sayagain-jli-'));
  try {
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(root, rel);
      mkdirSync(join(abs, '..'), { recursive: true });
      writeFileSync(abs, body);
    }
    return findJournalLocalIds(root, opts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const cases = [
  [
    'a dangling id in a source comment is found',
    () => scan({ 'src/track.ts': `// enforced here (${id('A1.2')})\nexport const x = 1\n` }),
    (h) => h.length === 1 && h[0].file === 'src/track.ts' && h[0].line === 1 && h[0].id === id('A1.2'),
  ],
  [
    'a dangling id in a test NAME is found too',
    () => scan({ 'src/a.test.ts': `describe('the badge says which state it is in (${id('T1.5')})', () => {})\n` }),
    (h) => h.length === 1 && h[0].id === id('T1.5'),
  ],
  // ---- the four forms the first version could not see, each from a real site ----
  [
    'the HYPHEN form is caught — the miss that let 105 through',
    () => scan({ 'src/limit.test.ts': `// written from ${hid('B3.1')}, without reading the code\n` }),
    (h) => h.length === 1 && h[0].id === hid('B3.1'),
  ],
  [
    'a citation SPLIT across a wrapped comment is one citation, reported where it starts',
    () => scan({ 'src/strip.vue': `// a phrase somebody chose to save. AC\n// A2.3 makes it a named surface\n` }),
    (h) => h.length === 1 && h[0].line === 1 && h[0].split === true,
  ],
  [
    'a PLACEHOLDER letter after the dot is still a citation',
    () => scan({ 'src/scrub.test.ts': `throw new Error('${id('A2.x')} says this is dropped')\n` }),
    (h) => h.length === 1 && h[0].id === id('A2.x'),
  ],
  [
    'a journal ITEM name is caught even with no `AC` in the sentence',
    () => scan({ 'e2e/a.spec.ts': `// the one call site ${itm('A1')} wires for itself\n` }),
    (h) => h.length === 1 && h[0].id === itm('A1'),
  ],
  [
    'an item name capitalised at the start of a sentence is caught too',
    () => scan({ 'e2e/b.spec.ts': `// about the pipe, not the count. ${itm('A2').replace('i', 'I')} wired them.\n` }),
    (h) => h.length === 1,
  ],
  // ---- and the forms that must never be caught ----
  [
    'permanent register ids alone are not a finding (AC-104)',
    () => scan({ 'docs/srs.md': '| AC-104 | The built manifest asks for no new permission. |\n| AC-97 | on by default |\n' }),
    (h) => h.length === 0,
  ],
  [
    "story-local checks alone are not a finding (DEV_RULES §5's AC <story>.<n>)",
    () => scan({ 'story.md': '- AC 5.4.2 holds\n- AC 10.1 holds\n- AC 4.3.1 holds\n' }),
    (h) => h.length === 0,
  ],
  [
    'both legitimate forms together are still not a finding',
    () => scan({ 'mixed.md': 'AC-104 and AC 10.1 and AC-97, all fine.\n' }),
    (h) => h.length === 0,
  ],
  [
    'the hyphen form does NOT swallow the permanent register — the letter is what tells them apart',
    () => scan({ 'srs.md': '| AC-104 | … |\n| AC-97 | … |\n| AC-110 | … |\n' }),
    (h) => h.length === 0,
  ],
  [
    'a wrapped comment that merely ENDS in the word AC is not a citation',
    () => scan({ 'x.ts': '// nothing here but the letters AC\n// and an ordinary next line\n' }),
    (h) => h.length === 0,
  ],
  [
    'an id living ONLY in the journal is lawful — that is its one home',
    () => scan({ [JOURNAL_REL]: `**${id('A1.2')} — nothing about the account ever leaves.**\n` }),
    (h) => h.length === 0,
  ],
  [
    'the same id cited outside the journal IS a finding, even while the journal defines it',
    () => scan({
      [JOURNAL_REL]: `**${id('A1.2')} — nothing about the account ever leaves.**\n`,
      'src/scrub.ts': `// the criterion with teeth (${id('A1.2')})\n`,
    }),
    (h) => h.length === 1 && h[0].file === 'src/scrub.ts',
  ],
  [
    'every occurrence is reported, not just the first file',
    () => scan({ 'a.ts': `// ${id('A1.6')}\n// ${id('A1.7')}\n`, 'b/c.ts': `// ${id('T1.4')}\n` }),
    (h) => h.length === 3,
  ],
  [
    'excluded directories are not walked',
    () => scan({
      'node_modules/p/i.js': `// ${id('A1.2')}\n`,
      'dist/o.js': `// ${id('A1.2')}\n`,
      '.output/x.js': `// ${id('A1.2')}\n`,
    }),
    (h) => h.length === 0,
  ],
  [
    'a binary file is skipped rather than read as text',
    () => scan({ 'icon.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x41, 0x43, 0x20, 0x41, 0x31, 0x2e, 0x32]) }),
    (h) => h.length === 0,
  ],
  [
    'a multi-letter item prefix is still an item prefix',
    () => scan({ 'x.md': `see ${id('AB2.10')} for the rule\n` }),
    (h) => h.length === 1 && h[0].id === id('AB2.10'),
  ],
  [
    'a word ending in those two letters is not a citation — the word boundary holds',
    () => scan({ 'x.md': `the M${id('A1.2')} address\n` }),
    (h) => h.length === 0,
  ],
];

let failed = 0;
for (const [name, run, ok] of cases) {
  let hits;
  try { hits = run(); } catch (err) { failed++; console.log(`FAIL  ${name}  → threw: ${err.message}`); continue; }
  if (ok(hits)) console.log(`ok    ${name}`);
  else { failed++; console.log(`FAIL  ${name}  → ${JSON.stringify(hits)}`); }
}

console.log(failed ? `\n${failed} case(s) failed` : `\nall ${cases.length} cases pass`);
process.exit(failed ? 1 : 0);
