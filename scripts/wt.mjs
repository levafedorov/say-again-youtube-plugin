#!/usr/bin/env node
// Worktree manager — the one way tracks are created and retired (docs/DEV_RULES.md §3, §4).
//
//   node scripts/wt.mjs new <branch> [--install] [--from-main]
//                                                  create worktree + branch off the open
//                                                  batch branch (or off main if none)
//   node scripts/wt.mjs list                       worktrees with branch / dirty / merged state
//   node scripts/wt.mjs done <branch>              merged-branch close-out: remove worktree, delete branch
//
// `new`:  branch must use a DEV_RULES namespace (story/ fix/ spike/ docs/ chore/).
//         batch/ is refused on purpose — it lives in the main worktree (§4.7, §13.1).
//         Base: if the main worktree is sitting on a batch/ branch, that is the base —
//         tracks descend from the batch, not from main (§13.1), which is what makes the
//         build Lev tests and the commits that land identical. --from-main overrides it,
//         which is what a fast fix needs while a batch is open (§13.11).
//         Worktree lands at ../say-again-<branch-with-slashes-as-dashes>.
//         Links .claude/skills into the new worktree (junction — the 13 MB vendored
//         skill library stays out of git; _bmad/ itself is committed and just travels).
//         Copies local .env files (gitignored, unrecoverable) so backend/build work.
//         pnpm install is NOT run unless --install is passed (doc work needs none).
// `done`: refuses if the worktree is dirty or the branch is not merged into main.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, copyFileSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, resolve, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NAMESPACES = ['story/', 'fix/', 'spike/', 'docs/', 'chore/'];
const ENV_FILES = ['packages/backend/.env', 'packages/extension/.env'];

const git = (args, opts = {}) => {
  const out = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts });
  return typeof out === 'string' ? out.trim() : ''; // stdio:'inherit' yields null
};
const fail = (msg) => { console.error(`wt: ${msg}`); process.exit(1); };

const [cmd, branch, ...flags] = process.argv.slice(2);

const wtDirFor = (b) => resolve(ROOT, '..', `say-again-${b.replaceAll('/', '-')}`);

function worktrees() {
  // porcelain: blocks of "worktree <path>\nHEAD <sha>\n(branch refs/heads/<b>|detached)"
  return git(['worktree', 'list', '--porcelain']).split('\n\n').map((block) => {
    const path = block.match(/^worktree (.+)$/m)?.[1];
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? '(detached)';
    return { path, branch };
  });
}

if (cmd === 'new') {
  if (!branch) fail('usage: wt new <branch> [--install] [--from-main]');
  if (branch.startsWith('batch/'))
    fail('a batch/ branch never gets a worktree — it is cut from main IN THE MAIN WORKTREE, because that is where the build Lev loads must come from (DEV_RULES §4.7, §13.1). Use: git checkout -b ' + branch);
  if (!NAMESPACES.some((n) => branch.startsWith(n)))
    fail(`branch must use a DEV_RULES §3 namespace (${NAMESPACES.join(' ')}): got "${branch}"`);

  const dir = wtDirFor(branch);
  if (existsSync(dir)) fail(`${dir} already exists`);

  // Tracks descend from the open batch, not from main (§13.1). The main worktree is the
  // first entry `git worktree list` reports, and the batch branch is what it is sitting on.
  const openBatch = worktrees()[0]?.branch ?? '';
  const base = (!flags.includes('--from-main') && openBatch.startsWith('batch/')) ? openBatch : 'main';
  if (base !== 'main') console.log(`wt: basing ${branch} on the open batch ${base} (pass --from-main for a fast fix)`);

  const branchExists = git(['branch', '--list', branch]) !== '';
  git(branchExists
    ? ['worktree', 'add', dir, branch]
    : ['worktree', 'add', dir, '-b', branch, base], { stdio: 'inherit', encoding: undefined });

  // Vendored skill library: junction per skill, not copy, not commit (DEV_RULES §1.3).
  // Per-skill (not whole-dir) because the Claude Code harness materializes its own
  // project skills (doc-checker, doc-rules, …) into a new worktree's .claude/skills
  // concurrently — we link only what is missing and never fight it.
  const skillsSrc = join(ROOT, '.claude', 'skills');
  if (existsSync(skillsSrc)) {
    const skillsDst = join(dir, '.claude', 'skills');
    mkdirSync(skillsDst, { recursive: true });
    let linked = 0;
    for (const entry of readdirSync(skillsSrc)) {
      const target = join(skillsSrc, entry);
      const link = join(skillsDst, entry);
      if (!lstatSync(target).isDirectory()) continue;
      if (lstatSync(link, { throwIfNoEntry: false })) continue; // harness got there first — fine
      symlinkSync(target, link, 'junction');
      linked++;
    }
    console.log(`wt: linked ${linked} skills from .claude/skills`);
  }

  // Local secrets are gitignored and unrecoverable — carry them over.
  for (const f of ENV_FILES) {
    const src = join(ROOT, f);
    if (existsSync(src)) { copyFileSync(src, join(dir, f)); console.log(`wt: copied ${f}`); }
  }

  if (flags.includes('--install'))
    execFileSync('pnpm', ['install'], { cwd: dir, stdio: 'inherit', shell: true });
  else
    console.log('wt: skipped pnpm install (pass --install when you need to build/test)');

  console.log(`\nwt: ready — ${dir} [${branch}]`);

} else if (cmd === 'list') {
  for (const wt of worktrees()) {
    const dirty = git(['-C', wt.path, 'status', '--porcelain']) !== '' ? 'DIRTY' : 'clean';
    let merged = '';
    if (wt.branch !== 'main' && wt.branch !== '(detached)') {
      try {
        execFileSync('git', ['merge-base', '--is-ancestor', wt.branch, 'main'], { cwd: ROOT });
        merged = 'merged→main';
      } catch { merged = 'not merged'; }
    }
    console.log(`${wt.path}  [${wt.branch}]  ${dirty}  ${merged}`);
  }

} else if (cmd === 'done') {
  if (!branch) fail('usage: wt done <branch>');
  if (branch === 'main') fail('refusing to operate on main');

  const wt = worktrees().find((w) => w.branch === branch);
  if (wt) {
    if (git(['-C', wt.path, 'status', '--porcelain']) !== '')
      fail(`worktree ${wt.path} is DIRTY — commit or discard first`);
  }
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', branch, 'main'], { cwd: ROOT });
  } catch {
    fail(`branch "${branch}" is not merged into main — merge it first (wt done never force-deletes)`);
  }

  if (wt) { git(['worktree', 'remove', wt.path], { stdio: 'inherit', encoding: undefined }); console.log(`wt: removed ${wt.path}`); }
  git(['branch', '-d', branch]);
  console.log(`wt: deleted local branch ${branch}`);
  if (git(['ls-remote', '--heads', 'origin', branch]) !== '') {
    git(['push', 'origin', '--delete', branch], { stdio: 'inherit', encoding: undefined });
    console.log(`wt: deleted origin/${branch}`);
  }

} else {
  fail('usage: wt <new|list|done> …');
}
