#!/usr/bin/env node
// Exercises scripts/guard-git.mjs the way the harness does: JSON on stdin, exit code out.
//
//   node scripts/guard-git.test.mjs        (or, with its siblings: pnpm test:scripts)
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
//
// ---------------------------------------------------------------------------------------
// Why this test builds its own repository instead of pointing at the one it lives in
// ---------------------------------------------------------------------------------------
//
// The first version of this file took its two subjects from `git worktree list`: the first
// entry was assumed to be the main worktree and assumed to be standing on `main`, and four
// cases — the four that assert committing and merging on `main` are refused — leaned on that
// assumption. Those four are the entire reason `guard-git.mjs` exists; everything else it
// does is a detail beside them.
//
// The assumption is false for most of any working day, and false in exactly the two places
// that matter:
//
//   - While a batch is open the main worktree sits on `batch/<slug>`, not on `main`
//     (DEV_RULES §13.1) — that is the normal state for the whole life of a batch, not an
//     edge case. Under it the four cases did not block, and the test reported failure.
//   - On a pull request `actions/checkout` leaves a detached merge commit and no local
//     `main` branch anywhere, so in CI — the one environment where a red suite has to mean
//     something — the same four would fail on changes that have nothing to do with them.
//
// A test that reads ambient repository state as if it were a fixture is not testing the
// guard, it is testing where the developer happened to be standing. And a merge gate that is
// red by default is not a gate (DEV_RULES §10; DW-73 in deferred-work.md records what that
// disease has already cost this project — a suite everybody re-runs instead of reading).
//
// So: the fixture is a throwaway git repository in a temp directory, with a `main` checkout
// and a linked worktree on a track branch — the two shapes the guard distinguishes, built
// rather than borrowed. The alternative considered was to keep reading the real repository
// but find the worktree that is genuinely on `main` and skip the four cases when none is;
// it is a much smaller change and it was rejected, because "skip when absent" would silence
// precisely the four strongest cases in precisely the environment (CI, detached HEAD, no
// local `main`) where nobody is watching. The cost of building a fixture is a dozen lines of
// setup, paid once; it buys the same verdict from a batch branch, from a track worktree,
// from `main`, and from a detached CI checkout.
//
// The house precedent is `journal-local-ids.test.mjs`, which builds real temp trees and calls
// the real function for the same reason: §12.1 records this guard failing three times on its
// first real use, and its first test "passing" while exercising something the real path never
// did.
//
// One consequence worth stating plainly: this file no longer asserts anything about the
// repository it lives in. That is deliberate. Any case that read the ambient checkout would
// have to pass on a batch branch, on `main` and on a detached HEAD at once, which means it
// could assert nothing about the branch — the only property under test here.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = resolve(ROOT, 'scripts', 'guard-git.mjs');

const C = 'com' + 'mit'; // split so this file's own text cannot trip a future text-scanning rule

// Forward slashes throughout: the payloads are command strings, and a Windows backslash path
// written into one would be read as escaping by anything downstream. Git accepts either.
const slash = (p) => p.replaceAll('\\', '/');

// --- the fixture -------------------------------------------------------------------------
//
// Identity and signing are passed per-invocation rather than written into the repo: the
// machine running this may have neither configured (CI has neither), and a commit that
// cannot be made means no HEAD, and no HEAD means `rev-parse --abbrev-ref` fails and the
// guard — correctly, by its own "never block on our own failure" rule — lets everything
// through, turning every expectation in this file upside down.
const IDENTITY = [
  '-c', 'user.name=guard test',
  '-c', 'user.email=guard@test.invalid',
  '-c', 'commit.gpgsign=false',
];

const FIXTURE = mkdtempSync(join(tmpdir(), 'sayagain-guard-'));
// These two names are ours and contain no space on any machine — which is what lets the
// bare-path cases below be written at all (see the note above `cases`).
const MAIN = slash(join(FIXTURE, 'main-worktree'));
const TRACK = slash(join(FIXTURE, 'track-worktree'));

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const buildFixture = () => {
  // `init.defaultBranch` is set explicitly because the branch NAME is the whole subject of
  // this test — inheriting whatever the machine's git prefers would make the fixture as
  // ambient as the thing it replaces.
  git(['-c', 'init.defaultBranch=main', 'init', MAIN]);
  git([...IDENTITY, C, '--allow-empty', '-m', 'init'], MAIN);
  // A real linked worktree on a track branch, not a second independent repository: this is
  // the exact shape the guard got wrong the first time round.
  git(['worktree', 'add', '-b', 'fix/sample', TRACK], MAIN);
};

// A case may ask for the fixture to be moved somewhere first; `restore` puts it back, so the
// order of the list stays irrelevant. `cwd` says where the hook process itself is spawned —
// in real use that is the session's directory, the main worktree, which is the default.
const prepare = (setup) => {
  if (setup?.trackBranch) git(['checkout', '-b', setup.trackBranch], TRACK);
  if (setup?.detachMain) git(['checkout', '--detach', 'HEAD'], MAIN);
};
const restore = (setup) => {
  if (setup?.trackBranch) git(['checkout', 'fix/sample'], TRACK);
  if (setup?.detachMain) git(['checkout', 'main'], MAIN);
};

// Note on how the paths below are WRITTEN, which is a subject of its own: the guard parses
// three forms of `cd` — double-quoted, single-quoted and bare (`guard-git.mjs:60`, and the
// same three for an explicit `-C` at `:69`). A test that writes every path the same way
// covers one branch of that parse and leaves the others free to be deleted by anyone
// simplifying the guard, who would then watch this file go green while the guard lost the
// ability to see where a command went. The bare form is not a curiosity — it is what every
// command in this project actually looks like (`cd C:/Users/.../say-again-fix-x && git …`),
// and the failure it would cause is either the refusal §12.1 records verbatim, or its mirror:
// the session sits on a batch branch, the command cds into a checkout that IS on `main`, the
// guard cannot see the cd, falls back to its own directory, and lets a commit land on `main`.
//
// So both forms appear below. The bare cases use paths RELATIVE to the main worktree rather
// than absolute ones, because an absolute temp path may contain a space —
// `C:\Users\John Smith\AppData\Local\Temp` — and a bare case written with one would be
// asserting something no shell would ever mean. Relative sibling paths are also a form that
// occurs in real life here, where the worktrees sit next to each other.
const cases = [
  // The hook is spawned by the harness in the session's directory — the main worktree — so
  // "no cd at all" means "acts on whatever branch that directory is on". The fixture's main
  // checkout is passed as the guard process's cwd below, which is what makes this case say
  // something instead of reporting where the developer was standing.
  ['no cd at all (hook cwd = main worktree)', `git ${C} -m x`, 'block'],
  ['cd into MAIN, then commit', `cd "${MAIN}" && git ${C} -m x`, 'block'],
  ['merge into main', `cd "${MAIN}" && git merge --no-ff foo`, 'block'],
  // The acknowledgement has to work THE WAY IT IS TYPED. An earlier version of this test set
  // the variable in the child's environment and passed, while the real thing was unreachable:
  // a hook is spawned by the harness, so a variable written in front of a shell command never
  // reaches it. Test the string, because the string is what a human actually writes.
  ['merge into main, acknowledged in the command text', `cd "${MAIN}" && SAYAGAIN_MERGE_OK=1 git merge --no-ff foo`, 'pass'],
  ['merge-base is not a merge', `cd "${MAIN}" && git merge-base --is-ancestor a b`, 'pass'],
  ['worktree add', `cd "${MAIN}" && git worktree add ../x`, 'block'],
  ['worktree add hidden behind &&', `echo hi && git worktree add ../x`, 'block'],
  ['force push', `cd "${MAIN}" && git push --force origin main`, 'block'],
  ['push --force-with-lease is not a force push', `cd "${MAIN}" && git push --force-with-lease origin main`, 'pass'],
  // Two ways a printed git command must not be executed, and they are NOT the same way.
  // Unquoted, the text looks exactly like a command — whitespace before `git` and all — and
  // only the echo/printf/cat skip (`guard-git.mjs:65`) keeps it from being judged. Quoted,
  // there is a `"` immediately before `git`, so the guard's "is there a git call here at all"
  // test never matches and no rule is reached. Keeping both means the two reasons fail
  // separately; with only the quoted one, deleting the echo skip entirely costs nothing.
  ['a segment that only PRINTS a git command', `echo git ${C} -m x > /dev/null`, 'pass'],
  ['the same, quoted — not even recognised as a git call', `echo "git ${C} -m x" > /dev/null`, 'pass'],
  ['ordinary read-only git', `cd "${MAIN}" && git status --porcelain`, 'pass'],
  ['cd into a track worktree, then commit', `cd "${TRACK}" && git ${C} -m x`, 'pass'],
  ['merge from a track worktree', `cd "${TRACK}" && git merge --no-ff foo`, 'pass'],
  ['an explicit -C wins over an earlier cd', `cd "${TRACK}" && git -C "${MAIN}" ${C} -m x`, 'block'],
  // ---- the same two, written the way commands are actually written: no quotes ----
  ['a BARE cd into a track worktree, then commit', `cd ../track-worktree && git ${C} -m x`, 'pass'],
  ['a BARE -C wins over a bare cd', `cd ../track-worktree && git -C ../main-worktree ${C} -m x`, 'block'],
  // The fixture also lets the two states no real checkout can be put into on demand be
  // tested. Both must pass, or the guard would refuse ordinary work.
  ['a branch merely NAMED like main is not main', `cd "${TRACK}" && git ${C} -m x`, 'pass', { trackBranch: 'chore/mainline' }],
  // The CI shape, built rather than approximated: on a pull request `actions/checkout` leaves
  // the ROOT checkout — the very directory the hook process runs in — on a detached merge
  // commit, with no local `main` anywhere and no `cd` in front of the command. Read literally
  // that is "commit on whatever this directory is on", and if a detached head ever read as
  // `main` the guard would refuse every job in CI.
  ['a detached HEAD is not main (the pull-request checkout)', `git ${C} -m x`, 'pass', { detachMain: true }],
];

let failed = 0;
let broken = null; // the fixture itself gave way — see below

// Everything that touches the fixture runs inside this try, and the temp directory is removed
// in the `finally`. Any of the git calls throws on a non-zero exit, and before this the
// cleanup sat after them in straight-line code: one failed `init` and Lev got a Node stack
// plus a `sayagain-guard-…` repository left in his temp directory for good — on Windows git's
// object files are read-only, so even removing it by hand can resist. Note `process.exit()`
// does NOT unwind, so the exits stay outside this block.
try {
  buildFixture();

  for (const [name, command, want, setup] of cases) {
    prepare(setup);

    const r = spawnSync('node', [GUARD], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
      encoding: 'utf8',
      // Where the hook itself is spawned — the session's main worktree in real use, which is
      // also what the bare relative paths above are relative to.
      cwd: MAIN,
      // The guard only polices ITS OWN repository, so the fixture has to say it is that
      // one — otherwise every case below passes by being skipped, which is a green suite
      // that proves nothing.
      env: { ...process.env, SAYAGAIN_MERGE_OK: '', SAYAGAIN_GUARD_REPO: MAIN },
    });
    const got = r.status === 2 ? 'block' : 'pass';
    if (got !== want) { failed++; console.log(`FAIL  ${name}  → ${got} (want ${want})`); if (r.stderr) console.log(`      ${r.stderr.trim()}`); }
    else console.log(`ok    ${name}`);

    restore(setup);
  }
} catch (err) {
  broken = err;
} finally {
  // Best-effort: a fixture left behind is untidy, never a failure, and on Windows git's
  // read-only object files make removal fail often enough to matter.
  try { rmSync(FIXTURE, { recursive: true, force: true, maxRetries: 3 }); } catch { /* untidy, not broken */ }
}

// A fixture that could not be built or kept in the state a case needs is not a verdict on the
// guard in either direction, and must not read like one — so it says that in a sentence
// instead of throwing a stack at whoever ran it.
if (broken) {
  console.log('\nThe test could not build the throwaway repository it needs, so it says nothing');
  console.log('about the guard — neither that it works nor that it is broken. Something is wrong');
  console.log('with git on this machine, not with scripts/guard-git.mjs. Fix that and run again.');
  console.log(`\ngit said: ${String(broken.message).trim().split('\n')[0]}`);
  process.exit(1);
}

console.log(failed ? `\n${failed} case(s) failed` : `\nall ${cases.length} cases pass`);
process.exit(failed ? 1 : 0);
