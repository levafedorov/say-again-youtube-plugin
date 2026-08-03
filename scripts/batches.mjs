#!/usr/bin/env node
// The two journals — DEV_RULES §13.12.
//
//   node scripts/batches.mjs open <slug> "<what is in it>"   register + cut batch/<slug>
//   node scripts/batches.mjs journal                         (re)create the batch's own journal
//   node scripts/batches.mjs finish                          drop the journal, before the merge
//   node scripts/batches.mjs close <slug>                    drop the row, after the merge
//   node scripts/batches.mjs list                            what is open
//   node scripts/batches.mjs check                           drift, in both directions
//
// Two levels on purpose. `open-batches.md` on the trunk says WHICH batches are open;
// `batch-journal.md` on a batch branch says what is happening inside that one. They change at
// different rates — the register twice per batch, the journal several times a day — and the
// trunk is not touched while a batch is open, so frequent updates there are impossible anyway.
//
// Only open work is recorded, at either level. Closing removes the row AND the journal; there
// is no archive. History is the batch's merge commit, plus decision-log.md for anything worth
// telling as a story. A file that accumulates finished work is a file nobody reads.
//
// Why this command does the git work itself: the register lives on `main`, which is neither
// committed to by hand (§3) nor even checked out while a batch is open. Doing the whole
// operation in one place is what keeps the register from being the step everyone skips.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findJournalLocalIds } from './journal-local-ids.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = join(ROOT, '_bmad-output', 'implementation-artifacts');
const REGISTER = join(ARTIFACTS, 'open-batches.md');
const JOURNAL = join(ARTIFACTS, 'batch-journal.md');
const REGISTER_REL = '_bmad-output/implementation-artifacts/open-batches.md';
const JOURNAL_REL = '_bmad-output/implementation-artifacts/batch-journal.md';
const ROW = /^\|\s*`?batch\/([^`|\s]+)`?\s*\|/;

const fail = (msg) => { console.error(`batches: ${msg}`); process.exit(1); };
const today = () => new Date().toISOString().slice(0, 10);
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const gitLoud = (args) => execFileSync('git', args, { cwd: ROOT, stdio: 'inherit' });

const branch = () => git(['rev-parse', '--abbrev-ref', 'HEAD']);
const dirty = () => git(['status', '--porcelain']) !== '';
const read = () => readFileSync(REGISTER, 'utf8').split(/\r?\n/);
const rows = (lines) => lines
  .map((line, i) => ({ line, i, slug: line.match(ROW)?.[1] }))
  .filter((r) => r.slug);
const stamp = (lines) => lines.map((l) => l.startsWith('**Updated:**') ? `**Updated:** ${today()}` : l);
const save = (lines) => writeFileSync(REGISTER, stamp(lines).join('\n'));

const liveBranches = () => git(['branch', '--list', 'batch/*', '--format=%(refname:short)'])
  .split('\n').map((s) => s.trim()).filter(Boolean).map((b) => b.slice('batch/'.length));

const journalSkeleton = (slug, items) => `# Batch journal — batch/${slug}

**Opened:** ${today()}
**In it:** ${items}

Working state for THIS batch only, and only while it is open (\`DEV_RULES.md\` §13.12). It is
deleted at close-out — \`node scripts/batches.mjs finish\` — so nothing here survives into
\`main\`. Anything that deserves to outlive the batch is not journal material: a decision goes
to \`decision-log.md\`, a debt to \`deferred-work.md\`, a defect that shipped to
\`known-issues.md\`, a requirement to \`docs/\`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
`;

const [cmd, slug, ...rest] = process.argv.slice(2);

if (cmd === 'list') {
  const open = rows(read());
  if (!open.length) console.log('batches: none open');
  for (const r of open) console.log(r.line.trim());

} else if (cmd === 'open') {
  if (!slug) fail('usage: batches open <slug> "<what is in it>"');
  const items = rest.join(' ').trim();
  if (!items) fail('say what is in the batch — an unlabelled row is one nobody can act on');
  if (branch() !== 'main') fail(`a batch is cut from main, in the main worktree (§13.1) — you are on "${branch()}"`);
  if (dirty()) fail('the working tree is dirty — commit or discard first');
  if (git(['branch', '--list', `batch/${slug}`]) !== '') fail(`branch batch/${slug} already exists`);

  const lines = read();
  if (rows(lines).some((r) => r.slug === slug)) fail(`batch/${slug} is already registered`);
  const last = lines.reduce((acc, l, i) => (l.startsWith('|---') || ROW.test(l)) ? i : acc, -1);
  if (last === -1) fail(`no table found in ${REGISTER_REL}`);
  lines.splice(last + 1, 0, `| \`batch/${slug}\` | ${today()} | ${items} |`);
  save(lines);

  git(['add', REGISTER_REL]);
  git(['commit', '-m', `chore(batches): open batch/${slug}`]);
  gitLoud(['checkout', '-b', `batch/${slug}`]);
  writeFileSync(JOURNAL, journalSkeleton(slug, items));
  git(['add', JOURNAL_REL]);
  git(['commit', '-m', `chore(batches): journal for batch/${slug}`]);
  console.log(`\nbatches: batch/${slug} is open — register updated on main, journal at ${JOURNAL_REL}`);

} else if (cmd === 'journal') {
  const b = branch();
  if (!b.startsWith('batch/')) fail(`the journal lives on a batch branch — you are on "${b}"`);
  if (existsSync(JOURNAL)) fail(`${JOURNAL_REL} already exists — edit it, do not recreate it`);
  const s = b.slice('batch/'.length);
  const row = rows(read()).find((r) => r.slug === s);
  writeFileSync(JOURNAL, journalSkeleton(s, row?.line.split('|')[3]?.trim() ?? '(see the register)'));
  console.log(`batches: created ${JOURNAL_REL} — commit it on this branch`);

} else if (cmd === 'finish') {
  const b = branch();
  if (!b.startsWith('batch/')) fail(`run this on the batch branch before merging — you are on "${b}"`);
  if (!existsSync(JOURNAL)) fail(`${JOURNAL_REL} is already gone`);

  // The journal is about to be deleted, so every journal-local acceptance id citing it
  // becomes a pointer to nothing. Refuse while any survive — and print them HERE, while the
  // journal is still on disk, because it is the only thing that can say what they meant.
  //
  // This FAILS OPEN, deliberately, and that is the opposite of `guard-secrets.mjs`. That
  // one guards a secret, where the cost of one escaping is unbounded and permanent. This
  // one guards a citation: blocking a close-out because a file walk threw would cost more
  // than the rot it prevents, so an unexpected error warns and lets `finish` proceed.
  let dangling = [];
  try {
    dangling = findJournalLocalIds(ROOT, { exclude: [JOURNAL_REL] });
  } catch (err) {
    console.error(`batches: WARNING — could not scan for journal-local ids (${err.message}); finishing anyway`);
  }
  if (dangling.length) {
    for (const d of dangling) console.error(`  ${d.file}:${d.line}  ${d.id}`);
    fail(
      `${dangling.length} journal-local acceptance id(s) survive outside ${JOURNAL_REL}.\n` +
      `  Dropping the journal now would leave every one of them pointing at nothing.\n` +
      `  Repoint each to its permanent home in docs/ — the journal is still on disk to translate from — then run finish again.`,
    );
  }

  rmSync(JOURNAL);
  git(['add', '-A', JOURNAL_REL]);
  git(['commit', '-m', `chore(batches): drop the journal for ${b}`]);
  console.log(`batches: journal dropped — ${b} can now merge into main without carrying working state into the trunk`);

} else if (cmd === 'close') {
  if (!slug) fail('usage: batches close <slug>');
  if (branch() !== 'main') fail(`close runs on main, after the batch has merged (§13.9) — you are on "${branch()}"`);
  const lines = read();
  const row = rows(lines).find((r) => r.slug === slug);
  if (!row) fail(`batch/${slug} is not registered — nothing to close`);
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', `batch/${slug}`, 'main'], { cwd: ROOT });
  } catch {
    fail(`batch/${slug} is not merged into main yet — close is the LAST step (§13.9), not a way to hide an open batch`);
  }
  if (existsSync(JOURNAL))
    fail(`${JOURNAL_REL} came into main with the merge — the batch was merged without \`batches finish\`. Remove it and commit before closing.`);
  lines.splice(row.i, 1);
  save(lines);
  git(['add', REGISTER_REL]);
  git(['commit', '-m', `chore(batches): close batch/${slug}`]);
  console.log(`batches: closed batch/${slug} — the row is gone, not archived`);

} else if (cmd === 'check') {
  const listed = rows(read()).map((r) => r.slug);
  const live = liveBranches();
  const merged = (s) => {
    try { execFileSync('git', ['merge-base', '--is-ancestor', `batch/${s}`, 'main'], { cwd: ROOT }); return true; }
    catch { return false; }
  };
  const stale = listed.filter((s) => !live.includes(s));
  // A merged batch branch is not unregistered work — it is a close-out that stopped one step
  // short (§13.9 ends with deleting the branch), which is its own message.
  const unregistered = live.filter((s) => !listed.includes(s) && !merged(s));
  const leftover = live.filter((s) => merged(s));
  if (stale.length)
    console.error(`batches: STALE — listed but the branch is gone: ${stale.map((s) => `batch/${s}`).join(', ')}. Close it: node scripts/batches.mjs close <slug>`);
  if (unregistered.length)
    console.error(`batches: UNREGISTERED — the branch exists but the trunk cannot see it: ${unregistered.map((s) => `batch/${s}`).join(', ')}. Register it: node scripts/batches.mjs open <slug> "<what is in it>"`);
  if (leftover.length)
    console.error(`batches: CLOSE-OUT UNFINISHED — merged into main but still present: ${leftover.map((s) => `batch/${s}`).join(', ')}. Delete the branch — §13.9 ends there, and a merged branch that still exists is an error, not history (§3).`);
  if (stale.length || unregistered.length || leftover.length) process.exit(1);
  console.log(`batches: ok (${listed.length} open)`);

} else {
  fail('usage: batches <open|journal|finish|close|list|check> …');
}
