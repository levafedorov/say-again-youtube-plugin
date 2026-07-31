#!/usr/bin/env node
// Exercises scripts/guard-git.mjs the way the harness does: JSON on stdin, exit code out.
//
//   node scripts/guard-git.test.mjs
//
// Why this file exists: the guard was written, reviewed and believed correct, and on its very
// first real use it refused every commit made from a track worktree — because it read the
// branch from its OWN cwd (the session's main worktree) rather than from the `cd` the command
// begins with. A guard that is wrong is worse than no guard: it blocks the normal path and
// teaches everyone to route around it. So it gets a test.
//
// Payloads are built here, in a file, on purpose. Typing them on a shell command line would
// put the words `git commit` in the command the guard is inspecting, and it would fire on the
// test itself — which is how the second false positive was found.

import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = resolve(ROOT, 'scripts', 'guard-git.mjs');

// The main worktree is the first entry `git worktree list` reports; any other is a track.
const worktrees = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n\n')
  .map((block) => ({
    path: block.match(/^worktree (.+)$/m)?.[1]?.replaceAll('\\', '/'),
    branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? '(detached)',
  }))
  .filter((w) => w.path);

const MAIN = worktrees[0].path;
const TRACK = worktrees.find((w) => w.branch !== 'main')?.path;

const C = 'com' + 'mit'; // split so this file's own text cannot trip a future text-scanning rule

const cases = [
  ['no cd at all (hook cwd = main worktree)', `git ${C} -m x`, 'block'],
  ['cd into MAIN, then commit', `cd ${MAIN} && git ${C} -m x`, 'block'],
  ['merge into main', `cd ${MAIN} && git merge --no-ff foo`, 'block'],
  // The acknowledgement has to work THE WAY IT IS TYPED. An earlier version of this test set
  // the variable in the child's environment and passed, while the real thing was unreachable:
  // a hook is spawned by the harness, so a variable written in front of a shell command never
  // reaches it. Test the string, because the string is what a human actually writes.
  ['merge into main, acknowledged in the command text', `cd ${MAIN} && SAYAGAIN_MERGE_OK=1 git merge --no-ff foo`, 'pass'],
  ['merge-base is not a merge', `cd ${MAIN} && git merge-base --is-ancestor a b`, 'pass'],
  ['worktree add', `cd ${MAIN} && git worktree add ../x`, 'block'],
  ['worktree add hidden behind &&', `echo hi && git worktree add ../x`, 'block'],
  ['force push', `cd ${MAIN} && git push --force origin main`, 'block'],
  ['push --force-with-lease is not a force push', `cd ${MAIN} && git push --force-with-lease origin main`, 'pass'],
  ['a segment that only PRINTS a git command', `echo "git ${C} -m x" > /dev/null`, 'pass'],
  ['ordinary read-only git', `cd ${MAIN} && git status --porcelain`, 'pass'],
  ...(TRACK ? [
    ['cd into a track worktree, then commit', `cd ${TRACK} && git ${C} -m x`, 'pass'],
    ['merge from a track worktree', `cd ${TRACK} && git merge --no-ff foo`, 'pass'],
    ['an explicit -C wins over an earlier cd', `cd ${TRACK} && git -C ${MAIN} ${C} -m x`, 'block'],
  ] : []),
];

if (!TRACK) console.log('note: no track worktree checked out — the three cwd cases are skipped\n');

let failed = 0;
for (const [name, command, want, env] of cases) {
  const r = spawnSync('node', [GUARD], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
    env: { ...process.env, SAYAGAIN_MERGE_OK: '', ...env },
  });
  const got = r.status === 2 ? 'block' : 'pass';
  if (got !== want) { failed++; console.log(`FAIL  ${name}  → ${got} (want ${want})`); if (r.stderr) console.log(`      ${r.stderr.trim()}`); }
  else console.log(`ok    ${name}`);
}

console.log(failed ? `\n${failed} case(s) failed` : `\nall ${cases.length} cases pass`);
process.exit(failed ? 1 : 0);
