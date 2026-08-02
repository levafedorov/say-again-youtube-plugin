#!/usr/bin/env node
// PreToolUse hook for Bash/PowerShell — refuses to read secret files through the shell.
//
// WHY THIS EXISTS (added 2026-08-02, after it happened). `.claude/settings.json` already
// denied `Read(**/.env)` and friends. That rule gates the file-reading TOOL and nothing else,
// so `Get-Content packages/backend/.env` — or `cat`, or `type`, or `rg .` — walked straight
// past it. A survey subagent did exactly that during the analytics batch. Nothing reached git
// (`.env` is gitignored and untracked), but the guard was protecting only the agents that
// were not looking for a way round, which is the same as not protecting anything.
//
// DEV_RULES §12.1 states the principle this repairs: "a rule that is not enforceable by a
// script is a wish, not a rule" — and, from the same section, "a guard that is wrong is worse
// than no guard, because it blocks the normal path and teaches everyone to route around it."
// So this blocks READS of secret files and nothing else: writing them, listing the directory,
// checking that they exist, and every command that merely mentions a path are all left alone.
//
// Scope, stated honestly: this gates the AGENT's tool calls. Lev's own terminal is never
// gated, and that is deliberate — he is the authority (his decision, 2026-07-30).
//
// Test it by hand:
//   echo '{"tool_name":"Bash","tool_input":{"command":"cat packages/backend/.env"}}' | node scripts/guard-secrets.mjs
//   echo '{"tool_name":"Bash","tool_input":{"command":"cat packages/backend/.env.example"}}' | node scripts/guard-secrets.mjs

const read = async () => {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
};

const deny = (what, msg) => {
  process.stderr.write(
    `BLOCKED by scripts/guard-secrets.mjs — ${msg}\n` +
      `Offending path: ${what}\n` +
      `Secret files are never read by an agent, through any tool. If you need the SHAPE of\n` +
      `the configuration, read .env.example, src/config/env.ts, or the deploy workflow — they\n` +
      `carry every key name and no value. If a value is genuinely required, ask Lev to set it\n` +
      `himself; do not read it, echo it, grep it, or copy it into a report.\n`,
  );
  process.exit(2);
};

// The files worth protecting. `.env.example`, `.env.e2e` and `.env.*.example` are committed on
// purpose and carry no values, so they must stay readable — otherwise the guard blocks the
// normal path, which §12.1 says is worse than no guard at all.
const SECRET_PATH = /(^|[\s"'`=(\/\\])(\.env(?!\.example|\.e2e)(\.[A-Za-z0-9_-]+)?)(?![A-Za-z0-9_.-])/;
const SECRET_NAMED = /[\w./\\-]*(?:service-account|credentials|gcp[\w-]*|google-services-key-[\w-]*)[\w-]*\.json/i;

// Reading is what leaks. A command that only *mentions* a path — `cp`, `test -f`, `ls`, a
// heredoc that WRITES one — is left alone, because blocking those trains people to work
// around the guard rather than with it.
const READERS =
  /\b(cat|bat|less|more|head|tail|nl|od|xxd|strings|type|sed|awk|grep|egrep|fgrep|rg|ag|ack|Get-Content|gc|Select-String|sls|Import-Csv|Get-Item|source)\b/i;
// Whole-file consumption that names no reader, e.g. `node -e "...readFileSync('.env')..."`,
// `python -c`, `. ./.env`, `export $(cat .env)`, `< .env`.
const INDIRECT = /(readFile|read_file|open\s*\(|dotenv|<\s*[\w./\\-]*\.env|\$\(\s*cat)/i;

// Strip a UTF-8 BOM before parsing. This is not hypothetical tidiness: PowerShell prepends one
// when a string is piped into a native command, `JSON.parse` threw on it, and the first version
// of this guard answered that by allowing everything — it "passed" ten test cases while
// blocking none of them. Same failure DEV_RULES §12.1 records for `guard-git.mjs`, whose
// acknowledgement test passed by setting a variable no shell ever sets.
const raw = (await read()).replace(/^﻿/, '');
let command = '';
let parsed = true;
try {
  command = JSON.parse(raw || '{}')?.tool_input?.command ?? '';
} catch {
  parsed = false;
}

// FAIL CLOSED, and only here. `guard-git.mjs` fails open on a malformed payload on purpose —
// blocking someone's commit because our own hook broke is worse than the rule it enforces.
// A secrets guard is the opposite: a payload we cannot read, that still has a secret path in
// its bytes, is exactly the shape an evasion would take, and allowing it is how a guard turns
// decorative. So an unparseable payload is inspected as raw text and refused if it names one.
if (!parsed) {
  const hit = raw.match(SECRET_PATH)?.[2] ?? raw.match(SECRET_NAMED)?.[0];
  if (hit && (READERS.test(raw) || INDIRECT.test(raw))) {
    deny(hit, 'the payload could not be parsed, and its raw text reads a secret file.');
  }
  process.exit(0);
}
if (!command.trim()) process.exit(0);

// PROSE IS NOT A COMMAND. This guard blocked its own commit, because the commit message
// explained what it does and therefore contained the words `.env` and `Get-Content` — the
// exact §12.1 failure of "a guard that is wrong blocks the normal path and teaches everyone
// to route around it". So quoted spans are removed before analysis, with one distinction that
// keeps the guard honest: a quoted span containing whitespace is prose (a commit message, a
// heredoc, a `-m` body) and is dropped, while a quoted span with no whitespace is a path
// (`cat ".env"`) and is kept. Evasion by quoting therefore still fails.
const stripProse = (s) =>
  s
    .replace(/@'[\s\S]*?'@|@"[\s\S]*?"@/g, ' ') // PowerShell here-strings
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?^\s*\2/gm, ' ') // bash heredocs
    .replace(/'([^']*)'|"([^"]*)"/g, (_m, a, b) => {
      const inner = a ?? b ?? '';
      return /\s/.test(inner) ? ' ' : inner;
    });

// Segment by segment: a forbidden read hidden behind `&&` or a pipe still counts.
for (const segment of stripProse(command).split(/&&|\|\||;|\n|\|/)) {
  const path = segment.match(SECRET_PATH)?.[2] ?? segment.match(SECRET_NAMED)?.[0];
  if (!path) continue;
  if (READERS.test(segment) || INDIRECT.test(segment)) {
    deny(
      path,
      'this command reads a secret file through the shell, which walks past the ' +
        'Read(**/.env) deny rule instead of honouring it.',
    );
  }
}

process.exit(0);
