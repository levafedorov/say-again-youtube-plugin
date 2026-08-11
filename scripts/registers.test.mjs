#!/usr/bin/env node
// Exercises the register guard.
//
//   node --test scripts/registers.test.mjs      (or `pnpm test:scripts`, which is in CI)
//
// Why this file exists, in the same words as `guard-git.test.mjs` and `journal-local-ids.test.mjs`:
// a guard that is wrong is worse than no guard, because it blocks the normal path and teaches
// everyone to route around it. `DEV_RULES.md` §12.1 records `guard-git.mjs` failing three times on
// its first real use — and its first test "passing" by exercising an arrangement the real path
// never takes.
//
// EVERY FAKE ID BELOW IS ASSEMBLED FROM PARTS rather than written out. This file lives inside the
// tree the guard's own citation scan walks, so a literal `DW-<n>` here for an id that does not
// exist would make the guard report a dangling citation — the test would break the thing it tests.
// That is not hypothetical: it is the identical trap `journal-local-ids.test.mjs` documents.
//
// The two NEGATIVE controls carry the most weight, because both come from real records in the
// file and both were false positives on the guard's first run:
//   - an id in backticks inside a resolution record is a cross-reference, not a closure
//     (`DW-89`, which that very record says is NOT closed);
//   - an id named AFTER the RESOLVED marker is a cross-reference too (DW-74, named in DW-67's
//     record as the residual that survives it).
// A guard that read either as "closed" would report the register broken for ever.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkRegisters, resolvedIds, citedIn, replaceIndex, titleOf, REPO, DW_PATH, T_PATH } from './registers.mjs';

/** `dw(900)` → the literal id, assembled so this file never contains one. */
const dw = (n) => `DW-${n}`;
const t = (n) => `T-${n}`;

const meta = (o = {}) => {
  const { sev = 'MEDIUM', trigger = 'when-touched', area = 'sync', found = '2026-01-01', checked = 'never', from = 'a batch' } = o;
  return `  — \`${sev}\` · trigger \`${trigger}\` · area \`${area}\` · found \`${found}\` · checked \`${checked}\` · from *${from}*`;
};

const dwFile = (entries, resolved = '') => [
  '# Deferred Work', '',
  '## Fix when that code is next opened — `when-touched` (n)', '',
  entries, '',
  '## Resolved', '',
  resolved, '',
].join('\n');

const tFile = (entries, resolved = '') => [
  '# Considerations', '',
  '## Sync, storage and the card deck — `sync`', '',
  entries, '',
  '## Resolved', '',
  resolved, '',
].join('\n');

const run = (dwText, tText, cited = []) =>
  checkRegisters({ dwText, tText, citedIds: new Set(cited) }).problems;

const okDw = `- **${dw(900)} — A thing that is wrong.**\n${meta()}\n  The full argument.`;
const okT = `### ${t(900)} — A thing we gave up\n**Status:** in force · area \`sync\` · decided \`2026-01-01\`\n- **Choice:** something.`;

// ---------------------------------------------------------------- the happy path

test('a well-formed pair of registers produces no problems', () => {
  assert.deepEqual(run(dwFile(okDw), tFile(okT)), []);
});

// ---------------------------------------------------------------- DW shape

test('a DW entry with no metadata line is reported', () => {
  const p = run(dwFile(`- **${dw(900)} — A thing.**\n  Body with no metadata.`), tFile(okT));
  assert.equal(p.length, 1);
  assert.match(p[0], /no metadata line/);
});

test('a malformed metadata line is reported rather than silently skipped', () => {
  const p = run(dwFile(`- **${dw(900)} — A thing.**\n  — \`MEDIUM\` trigger when-touched\n  Body.`), tFile(okT));
  assert.equal(p.length, 1);
  assert.match(p[0], /malformed/);
});

test('severity, trigger and area must come from the closed lists', () => {
  const bad = meta({ sev: 'URGENT', trigger: 'soon', area: 'everything' });
  const p = run(dwFile(`- **${dw(900)} — A thing.**\n${bad}\n  Body.`), tFile(okT));
  assert.equal(p.length, 3, p.join('\n'));
  assert.ok(p.some((x) => /severity "URGENT"/.test(x)));
  assert.ok(p.some((x) => /trigger "soon"/.test(x)));
  assert.ok(p.some((x) => /area "everything"/.test(x)));
});

test('checked must be a date or the word never — a blank or a mood is refused', () => {
  const p = run(dwFile(`- **${dw(900)} — A thing.**\n${meta({ checked: 'recently' })}\n  Body.`), tFile(okT));
  assert.equal(p.length, 1);
  assert.match(p[0], /checked "recently"/);
});

test('checked accepts the two legal values', () => {
  assert.deepEqual(run(dwFile(`- **${dw(900)} — A thing.**\n${meta({ checked: 'never' })}\n  x`), tFile(okT)), []);
  assert.deepEqual(run(dwFile(`- **${dw(900)} — A thing.**\n${meta({ checked: '2026-08-10' })}\n  x`), tFile(okT)), []);
});

test('a severity in the title that disagrees with the metadata line is caught', () => {
  // the older convention put the severity in the title; both may exist, they may not differ
  const e = `- **${dw(900)} — A thing (LOW — barely matters).**\n${meta({ sev: 'HIGH' })}\n  Body.`;
  const p = run(dwFile(e), tFile(okT));
  assert.equal(p.length, 1);
  assert.match(p[0], /title says LOW, the metadata line says HIGH/);
});

// ---------------------------------------------------------------- the defect this exists for

test('an entry that is open AND closed at once is reported — the 2026-08-10 defect', () => {
  const resolved = `- **What it was** (${dw(900)}) — **RESOLVED 2026-08-10.** Done.`;
  const p = run(dwFile(okDw, resolved), tFile(okT));
  assert.equal(p.length, 1, p.join('\n'));
  assert.match(p[0], /open AND named in Resolved/);
});

test('NEGATIVE CONTROL: a backticked id inside a resolution record is a cross-reference, not a closure', () => {
  // real shape: "(DW-94, and two of `DW-89`'s three causes) — **RESOLVED …**", where that record
  // says in as many words that the backticked one is NOT closed.
  const resolved = `- **Two things collided** (${dw(901)}, and two of \`${dw(900)}\`'s three causes) — **RESOLVED 2026-08-10.** Done.`;
  assert.deepEqual(run(dwFile(okDw, resolved), tFile(okT)), []);
  assert.ok(resolvedIds(dwFile(okDw, resolved), 'DW').has(901), 'the bare id must still count as closed');
  assert.ok(!resolvedIds(dwFile(okDw, resolved), 'DW').has(900), 'the backticked id must not');
});

// The backtick rule is checked on BOTH sides of the id, and for the form that actually occurs
// — `DW-89`, backticked at both ends — either half alone would do. Measured by mutation: deleting
// one half leaves the suite green, which is precisely the shape `DW-100` complains about. So each
// half gets its own case, using a half-formatted id. Those forms are not idiomatic markdown and
// are not expected in the file; the point is that neither half can be deleted unnoticed.
test('a leading backtick alone is enough to mark an id as a cross-reference', () => {
  const resolved = `- **Two things** (${dw(901)}, and \`${dw(900)} as well) — **RESOLVED 2026-08-10.** Done.`;
  assert.ok(!resolvedIds(dwFile(okDw, resolved), 'DW').has(900));
  assert.ok(resolvedIds(dwFile(okDw, resolved), 'DW').has(901));
});

test('a trailing backtick alone is enough to mark an id as a cross-reference', () => {
  const resolved = `- **Two things** (${dw(901)}, and ${dw(900)}\` as well) — **RESOLVED 2026-08-10.** Done.`;
  assert.ok(!resolvedIds(dwFile(okDw, resolved), 'DW').has(900));
  assert.ok(resolvedIds(dwFile(okDw, resolved), 'DW').has(901));
});

test('NEGATIVE CONTROL: an id named after the RESOLVED marker is a cross-reference, not a closure', () => {
  // real shape: DW-67's record ends "the residual is DW-74's to carry", and DW-74 is open.
  const resolved = `- **Something** (${dw(901)}) — **RESOLVED 2026-08-10.** The residual is ${dw(900)}'s to carry.`;
  assert.deepEqual(run(dwFile(okDw, resolved), tFile(okT)), []);
});

test('a still-live id named in the PROSE of a resolution record is not read as retired', () => {
  // real shape, from T-36's one-liner: "- **T-36** — … T-27 stays open; T-36 ≠ T-27."
  const resolved = `- **${t(901)}** — something was fixed. ${t(900)} stays open; ${t(901)} ≠ ${t(900)}.`;
  const ids = resolvedIds(tFile(okT, resolved), 'T');
  assert.ok(ids.has(901), 'the record\'s own id is retired');
  assert.ok(!ids.has(900), 'the id it merely mentions is not');
});

test('the scan stops at the section after Resolved', () => {
  // considerations.md ends with "## Notes", whose first bullet reads "T-1 / T-2 / T-3 are a
  // connected set" — reading to end-of-file made three live trade-offs look retired
  const file = [tFile(okT, `- **${t(901)}** — fixed.`), '## Notes', '', `- ${t(900)} and ${t(902)} are a connected set.`].join('\n');
  const ids = resolvedIds(file, 'T');
  assert.ok(ids.has(901));
  assert.ok(!ids.has(900) && !ids.has(902), 'a note after the section is not a resolution record');
});

test('bullets inside a full-text retired record are its argument, not further records', () => {
  const full = `### ${t(901)} — A thing\n**Status:** reversed 2026-08-06 · area \`sync\` · decided \`2026-01-01\`\n- **Revisit when:** the same pass as ${t(900)}.`;
  const ids = resolvedIds(tFile(okT, full), 'T');
  assert.ok(ids.has(901));
  assert.ok(!ids.has(900), 'an id cited inside a retired entry is not itself retired');
});

test('the same id twice in the open list is reported', () => {
  const p = run(dwFile(`${okDw}\n${okDw}`), tFile(okT));
  assert.ok(p.some((x) => /defined twice/.test(x)), p.join('\n'));
});

// ---------------------------------------------------------------- citations

test('a cited id that is defined nowhere is reported', () => {
  const p = run(dwFile(okDw), tFile(okT), [dw(902)]);
  assert.equal(p.length, 1);
  assert.match(p[0], /cited somewhere but is defined nowhere/);
});

test('a cited id that is open, or retired, resolves', () => {
  const resolved = `- **Gone** (${dw(901)}) — **RESOLVED 2026-08-10.** Done.`;
  assert.deepEqual(run(dwFile(okDw, resolved), tFile(okT), [dw(900), dw(901), t(900)]), []);
});

// ---------------------------------------------------------------- T shape

test('a T entry with no status line is reported', () => {
  const p = run(dwFile(okDw), tFile(`### ${t(900)} — A thing\n- **Choice:** x.`));
  assert.equal(p.length, 1);
  assert.match(p[0], /no status line/);
});

test('a reversed trade-off left in the live body is reported — the T-31 defect', () => {
  const live = `### ${t(900)} — A thing\n**Status:** reversed 2026-08-06 · area \`sync\` · decided \`2026-01-01\`\n- x`;
  const p = run(dwFile(okDw), tFile(live));
  assert.equal(p.length, 1, p.join('\n'));
  assert.match(p[0], /still in the live body/);
});

test('a trade-off still in force but filed under Resolved is reported', () => {
  const p = run(dwFile(okDw), tFile(okT, `### ${t(901)} — A thing\n**Status:** in force · area \`sync\` · decided \`2026-01-01\`\n- x`));
  assert.ok(p.some((x) => /says it still applies/.test(x)), p.join('\n'));
});

test('narrowed is a legal live status and reversed is not', () => {
  const narrowed = `### ${t(900)} — A thing\n**Status:** narrowed 2026-08-09 · area \`sync\` · decided \`2026-01-01\`\n- x`;
  assert.deepEqual(run(dwFile(okDw), tFile(narrowed)), []);
});

test('decided accepts a date or the word unrecorded, and nothing else', () => {
  const mk = (d) => `### ${t(900)} — A thing\n**Status:** in force · area \`sync\` · decided \`${d}\`\n- x`;
  assert.deepEqual(run(dwFile(okDw), tFile(mk('unrecorded'))), []);
  assert.deepEqual(run(dwFile(okDw), tFile(mk('2026-01-01'))), []);
  assert.match(run(dwFile(okDw), tFile(mk('June-ish')))[0], /decided "June-ish"/);
});

// ---------------------------------------------------------------- helpers

test('citedIn finds both namespaces and ignores lookalikes', () => {
  const found = citedIn(`see ${dw(900)} and ${t(900)}, but not DWX-1 or T_2`);
  assert.deepEqual([...found].sort(), [dw(900), t(900)].sort());
});

test('titleOf stops at the end of the title and does not drag the argument into the index', () => {
  // an entry is one list item: the body starts on the SAME line, and taking the whole line put
  // the first sentence of the argument into the generated table on the first run
  const head = `- **${dw(900)} — A short title (MEDIUM — why it matters).** The body starts right here.`;
  assert.equal(titleOf(head), 'A short title');
});

test('titleOf survives a bold span INSIDE the title', () => {
  // real shape, from DW-69: the inner bold is followed by a comma, the title's own close by a space
  const head = `- **${dw(900)} — A title naming the **language pair**, which matters (MEDIUM).** Body here.`;
  assert.equal(titleOf(head), 'A title naming the language pair, which matters');
});

// Git checks these files out CRLF on Windows and LF on Linux. The first version of replaceIndex
// always emitted `\n`, so the staleness check compared a generated `\n` block against a stored
// `\r\n` one and reported the index out of date on EVERY run — on Windows only, while CI stayed
// green. That is the same Windows-versus-Linux asymmetry the register already records for
// `pnpm --filter '*'`, inverted, and it was caught on the first run from the trunk after the
// merge. These three cases pin both directions.
const idxFile = (block, eol) => ['# x', '', '<!-- registers:index:start -->', '', block, '', '<!-- registers:index:end -->', '', 'tail'].join(eol);

test('replaceIndex is a no-op when the index is already current — LF', () => {
  const file = idxFile('BLOCK', '\n');
  assert.equal(replaceIndex(file, 'BLOCK'), file);
});

test('replaceIndex is a no-op when the index is already current — CRLF', () => {
  const file = idxFile('BLOCK', '\r\n');
  const out = replaceIndex(file, 'BLOCK');
  assert.equal(out, file, 'this is the case that made the guard cry wolf on every Windows run');
  assert.ok(!/[^\r]\n/.test(out), 'no bare LF may be introduced into a CRLF file');
});

test('replaceIndex writes a multi-line block in the file\'s own line ending', () => {
  const out = replaceIndex(idxFile('OLD', '\r\n'), 'A\nB');
  assert.ok(out.includes('A\r\nB'), 'the generated block must be re-joined with CRLF');
  assert.ok(!/[^\r]\n/.test(out), 'and must leave no bare LF behind');
});

test('replaceIndex refuses a file with no markers rather than corrupting it', () => {
  assert.throws(() => replaceIndex('# nothing here', 'block'), /index markers not found/);
});

test('a fenced example of an entry is not read as a real entry', () => {
  // both headers carry a worked example inside a code fence; a parser that reads it as real
  // reports a dangling id on every single run
  const withFence = ['# Deferred Work', '', '```', `- **${dw(902)} — An example.**`, '```', '',
    '## Fix when that code is next opened — `when-touched` (n)', '', okDw, '', '## Resolved', ''].join('\n');
  assert.deepEqual(run(withFence, tFile(okT)), []);
});

// ---------------------------------------------------------------- the real registers

test('the registers actually in this repository are clean', () => {
  const dwText = readFileSync(join(REPO, DW_PATH), 'utf8');
  const tText = readFileSync(join(REPO, T_PATH), 'utf8');
  // citations are not scanned here — that walks the whole tree and belongs to the CLI. This case
  // is about the two files' own shape, which is what a person editing them gets wrong.
  const { problems } = checkRegisters({ dwText, tText });
  assert.deepEqual(problems, [], problems.join('\n'));
});
