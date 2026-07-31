#!/usr/bin/env node
// PreToolUse hook for Bash/PowerShell — refuses the git operations DEV_RULES forbids.
//
// Why a hook and not a rule (DEV_RULES §12.1): the rules were agreed and then missed,
// because a written rule waits to be opened. Exit code 2 blocks the tool call and hands
// the reason back to the agent, which cannot be overlooked.
//
// Scope, stated honestly: this gates the AGENT's tool calls. Lev is the authority and is
// never blocked (his decision, 2026-07-30). And it cannot verify that Lev accepted a batch
// — it only makes merging to main impossible without an explicit acknowledgement, so the
// ask always happens.
//
// Test it by hand:
//   echo '{"tool_name":"Bash","tool_input":{"command":"git commit -m x"}}' | node scripts/guard-git.mjs

import { execFileSync } from 'node:child_process';

const read = async () => {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
};

const deny = (msg) => {
  process.stderr.write(`BLOCKED by scripts/guard-git.mjs — ${msg}\n`);
  process.exit(2);
};

const branchAt = (dir) => {
  try {
    const args = ['rev-parse', '--abbrev-ref', 'HEAD'];
    if (dir) args.unshift('-C', dir);
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return ''; // not a repo / git missing — do not block on our own failure
  }
};

const raw = await read();
let command = '';
try {
  command = JSON.parse(raw || '{}')?.tool_input?.command ?? '';
} catch {
  process.exit(0); // malformed payload is not the user's problem — never block on it
}
if (!command.trim()) process.exit(0);

// Compound commands are checked segment by segment; a forbidden call hidden behind && counts.
const segments = command.split(/&&|\|\||;|\n|\|/);

// Which branch a segment acts on depends on where it runs, and that is NOT this process's cwd:
// a command almost always starts with `cd <worktree>`, and the hook is spawned in the session's
// directory — the main worktree. Read literally, every commit made from a track worktree looked
// like a commit on `main` and was refused. So track `cd` across the segments, and let an
// explicit `-C` on the git call itself win over it.
let shellCwd = '';
const quoted = (s) => s?.replace(/^["']|["']$/g, '') ?? '';

for (const segment of segments) {
  const cd = segment.match(/^\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*$/);
  if (cd) { shellCwd = quoted(cd[1] ?? cd[2] ?? cd[3]); continue; }

  // A segment that only PRINTS text is not running it. Without this, quoting a git command —
  // in a test payload, a commit message, a heredoc — trips the guard on words nobody executed.
  if (/^\s*(echo|printf|cat)\b/.test(segment)) continue;

  if (!/(^|\s)git(\.exe)?\s/.test(` ${segment} `)) continue;

  const dir = segment.match(/-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  const cwd = dir ? quoted(dir[1] ?? dir[2] ?? dir[3]) : shellCwd;
  const onMain = () => branchAt(cwd) === 'main';

  if (/\bworktree\s+add\b/.test(segment))
    deny('worktrees are created only by `node scripts/wt.mjs new <branch>` (DEV_RULES §3) — it also links skills and carries the local .env files over.');

  if (/\bpush\b/.test(segment) && /(--force(?!-with-lease)|(^|\s)-f(\s|$)|\s\+refs)/.test(segment))
    deny('force-push rewrites shared history. If a branch is wrong, fix it forward.');

  if (/\bcommit\b/.test(segment) && onMain())
    deny('committing on `main` is forbidden (DEV_RULES §3). Cut a branch — `node scripts/wt.mjs new <namespace>/<slug>` — or, to open a batch, `git checkout -b batch/<slug>` in the main worktree (§13.1).');

  // The acknowledgement is looked for in the COMMAND TEXT, not in this process's environment.
  // A hook is spawned by the harness, so `SAYAGAIN_MERGE_OK=1 git merge …` never reaches it —
  // the variable belongs to a shell the hook does not run in. Read from the environment, the
  // escape hatch was unreachable and the rule was "merging into main is impossible", which is
  // not the rule anyone agreed to.
  const acknowledged = /SAYAGAIN_MERGE_OK=1/.test(command) || process.env.SAYAGAIN_MERGE_OK === '1';
  if (/\b(merge(?![-\w])|rebase\b|cherry-pick\b)/.test(segment) && onMain() && !acknowledged)
    deny('merging into `main` needs Lev\'s acceptance first (DEV_RULES §13.9): he loads the build from the batch branch, works the manual check-list, and says go. Ask him in this session; once he has said yes, re-run with SAYAGAIN_MERGE_OK=1 written into the command itself.');
}

process.exit(0);
