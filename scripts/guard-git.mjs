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

for (const segment of segments) {
  if (!/(^|\s)git(\.exe)?\s/.test(` ${segment} `)) continue;

  const dir = segment.match(/-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  const cwd = dir ? (dir[1] ?? dir[2] ?? dir[3]) : '';
  const onMain = () => branchAt(cwd) === 'main';

  if (/\bworktree\s+add\b/.test(segment))
    deny('worktrees are created only by `node scripts/wt.mjs new <branch>` (DEV_RULES §3) — it also links skills and carries the local .env files over.');

  if (/\bpush\b/.test(segment) && /(--force(?!-with-lease)|(^|\s)-f(\s|$)|\s\+refs)/.test(segment))
    deny('force-push rewrites shared history. If a branch is wrong, fix it forward.');

  if (/\bcommit\b/.test(segment) && onMain())
    deny('committing on `main` is forbidden (DEV_RULES §3). Cut a branch — `node scripts/wt.mjs new <namespace>/<slug>` — or, for a batch assembly branch, `git checkout -b review/<slug>` in the main worktree (§13.7).');

  if (/\b(merge(?![-\w])|rebase\b|cherry-pick\b)/.test(segment) && onMain() && process.env.SAYAGAIN_MERGE_OK !== '1')
    deny('merging into `main` needs Lev\'s acceptance of the batch first (DEV_RULES §13.7): he loads the review build, works the manual check-list, and says go. Ask him in this session; once he has said yes, re-run with SAYAGAIN_MERGE_OK=1 prefixed.');
}

process.exit(0);
