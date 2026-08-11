#!/usr/bin/env node
// Guard for the two registers — the debt register (DW) and the trade-off register (T).
//
//   node scripts/registers.mjs            check, and say what is wrong
//   node scripts/registers.mjs --write    regenerate the index block in each file, then check
//
// WHY THIS EXISTS. `DEV_RULES.md` §12 is blunt about it: a rule that is not enforceable by a
// script is a wish. Both registers had rules — an id retires but never dangles, a closed item
// moves to Resolved, one definition site — and nothing checked any of them. The price was
// measured on 2026-08-10: **seven DW entries were open and resolved at the same time**, because
// a batch close-out wrote the Resolved lines and never deleted the open ones, so the register
// told whoever read it to go and fix seven things that were already fixed. Nothing could have
// noticed. That is the class of failure this file closes.
//
// The shape it enforces is `DOC_RULES.md` rule 12. It deliberately does NOT enforce anything
// about length: the long prose in both files is a considered answer to entries that were once
// too short to be rebuilt from, and shortening them is not a goal here.
//
// The one field worth reading twice is `checked` — the date an entry was last read against the
// code, or `never`. An entry can assert for a year something the code stopped doing, and a stale
// entry is worse than a missing one because it looks authoritative. This script cannot tell
// whether an entry is true; it can only make the never-checked ones countable, which is the
// difference between a register that is trusted and one that is believed.

import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = join(HERE, '..');

export const DW_PATH = '_bmad-output/implementation-artifacts/deferred-work.md';
export const T_PATH = 'docs/mvp/considerations.md';

export const SEVERITIES = ['HIGH', 'MEDIUM-HIGH', 'MEDIUM', 'LOW-MED', 'LOW'];
export const TRIGGERS = ['before-event', 'needs-lev', 'when-touched', 'with-item', 'if-observed', 'none'];
export const AREAS = [
  'capture', 'navigation', 'sync', 'auth', 'billing', 'translate',
  'analytics', 'backend', 'browser-build', 'ui', 'harness', 'process',
];

/** The "next free id" announcement in each header is a promise, not a citation. */
export const NEXT_FREE = new Set(['DW-147', 'T-75']);

const INDEX_START = '<!-- registers:index:start';
const INDEX_END = '<!-- registers:index:end -->';

const DW_ENTRY = /^- \*\*`?DW-(\d+)`?\s*[—-]/;
const T_ENTRY = /^###\s+T-(\d+)\b/;
const DW_META = /^\s{2}—\s`([A-Z-]+)`\s·\strigger\s`([a-z-]+)`\s·\sarea\s`([a-z-]+)`\s·\sfound\s`([^`]+)`\s·\schecked\s`([^`]+)`\s·\sfrom\s\*(.+)\*\s*$/;
const T_STATUS = /^\*\*Status:\*\*\s(.+?)\s·\sarea\s`([a-z-]+)`\s·\sdecided\s`([^`]+)`\s*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Split a register into its entries. Fenced code blocks are skipped, because both headers
 * carry a worked example of an entry and a parser that reads it as a real one reports a
 * dangling id on every run — a guard that cries wolf is one people learn to skip.
 */
export function splitEntries(text, entryRe) {
  const lines = text.split(/\r?\n/);
  const resolvedAt = lines.findIndex((l) => /^## Resolved\s*$/.test(l));
  const out = [];
  let cur = null;
  let fenced = false;
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) { fenced = !fenced; if (cur) cur.lines.push(l); return; }
    if (!fenced) {
      const m = entryRe.exec(l);
      if (m) {
        if (cur) out.push(cur);
        cur = { id: Number(m[1]), line: i + 1, head: l, lines: [], resolved: resolvedAt !== -1 && i > resolvedAt };
        return;
      }
      if (cur && /^##\s/.test(l)) { out.push(cur); cur = null; return; }
    }
    if (cur) cur.lines.push(l);
  });
  if (cur) out.push(cur);
  return { entries: out, resolvedAt };
}

/**
 * The ids a `## Resolved` section actually CLOSES — which is not the same as the ids it
 * mentions, and getting that wrong is how this check would have cried wolf on its first run.
 *
 * A resolved record is `**What it was** (DW-51, some context) — **RESOLVED <date>** …`, and the
 * prose after the marker routinely names OTHER, still-open ids: DW-67's record ends "the residual
 * is DW-74's to carry", DW-51's names DW-129, DW-99's names DW-7. Those are cross-references, not
 * closures. So only the segment BEFORE the resolution marker counts.
 *
 * Inside that segment the file has one more convention, consistent across all 43 records and
 * worth keeping: an id being **closed** is written bare (`DW-94`), while an id merely referred to
 * is written in backticks. That is what separates the two in "(DW-94, and two of `DW-89`'s three
 * causes)" — DW-94 closed, DW-89 explicitly not. Honour it rather than reporting DW-89 for ever.
 */
export function resolvedIds(text, prefix) {
  const at = text.indexOf('\n## Resolved');
  if (at === -1) return new Set();
  const tail = text.slice(at);
  const ids = new Set();
  const MARKER = /—\s*\*\*(RESOLVED|RETIRED|OBSOLETE)/;
  const bare = new RegExp(`(^|[^\`\\w-])${prefix}-(\\d+)\\b(?!\`)`, 'g');

  const all = tail.split(/\r?\n/);
  let inFullRecord = false;
  for (let i = 0; i < all.length; i++) {
    const line = all[i];
    // Stop at the next top-level heading. `## Notes` follows `## Resolved` in considerations.md,
    // and reading to end-of-file swept its bullets in — "T-1 / T-2 / T-3 are a connected set"
    // made three live trade-offs look retired.
    if (i > 0 && /^##\s/.test(line) && !/^## Resolved/.test(line)) break;

    if (/^###\s/.test(line)) {                       // a record kept in full, e.g. "### T-31 — …"
      const m = new RegExp(`^###\\s+${prefix}-(\\d+)\\b`).exec(line);
      inFullRecord = !!m;
      if (m) ids.add(Number(m[1]));
      continue;
    }
    // Inside a full record the bullets are that entry's own argument, not further records.
    if (inFullRecord) continue;
    if (!/^- /.test(line)) continue;                 // not a record
    // Cut at the resolution marker; failing that, at the first em dash, which in both registers
    // separates "what this record closes" from the prose about it. Taking the whole line instead
    // swept up cross-references — T-36's one-liner ends "T-27 stays open", and T-27 is live.
    const cut = MARKER.exec(line);
    const dash = line.indexOf('—');
    const end = cut ? cut.index : dash !== -1 ? dash : line.length;
    for (const m of line.slice(0, end).matchAll(bare)) ids.add(Number(m[2]));
  }
  return ids;
}

/** Every DW/T id mentioned anywhere in a body of text. */
export function citedIn(text) {
  const out = new Set();
  for (const m of text.matchAll(/\b(DW|T)-(\d+)\b/g)) out.add(`${m[1]}-${m[2]}`);
  return out;
}

/**
 * The whole check, as a pure function so the test can drive it with synthetic registers
 * instead of the real ones — which is what stops the test passing because the repository
 * happens to be tidy today.
 */
export function checkRegisters({ dwText, tText, citedIds = new Set() }) {
  const problems = [];
  const p = (s) => problems.push(s);

  // ---- DW ----
  const dw = splitEntries(dwText, DW_ENTRY);
  const dwOpen = dw.entries.filter((e) => !e.resolved);
  const dwResolved = resolvedIds(dwText, 'DW');
  const dwStats = { open: dwOpen.length, never: 0, noTrigger: 0 };

  const seenDw = new Map();
  for (const e of dwOpen) {
    if (seenDw.has(e.id)) p(`DW-${e.id}: defined twice in the open list (lines ${seenDw.get(e.id)} and ${e.line})`);
    seenDw.set(e.id, e.line);

    if (dwResolved.has(e.id)) {
      p(`DW-${e.id}: open AND named in Resolved. A closed item must have its open entry deleted, not merely a Resolved line added — this is the exact defect that hid seven fixed items in the open list through 2026-08-10.`);
    }

    const meta = e.lines.find((l) => /^\s{2}—\s`/.test(l));
    if (!meta) { p(`DW-${e.id}: no metadata line (DOC_RULES rule 12)`); continue; }
    const m = DW_META.exec(meta);
    if (!m) { p(`DW-${e.id}: metadata line is malformed: ${meta.trim().slice(0, 90)}`); continue; }
    const [, sev, trigger, area, found, checked] = m;

    if (!SEVERITIES.includes(sev)) p(`DW-${e.id}: severity "${sev}" is not one of ${SEVERITIES.join('/')}`);
    if (!TRIGGERS.includes(trigger)) p(`DW-${e.id}: trigger "${trigger}" is not one of ${TRIGGERS.join('/')}`);
    if (!AREAS.includes(area)) p(`DW-${e.id}: area "${area}" is not one of ${AREAS.join('/')}`);
    if (!DATE.test(found)) p(`DW-${e.id}: found "${found}" is not a date`);
    if (checked !== 'never' && !DATE.test(checked)) p(`DW-${e.id}: checked "${checked}" must be a date or "never"`);

    // the older convention put the severity in the title too; if both exist they must agree
    const titleSev = (/\((HIGH|MEDIUM-HIGH|MEDIUM|LOW-MED|LOW)\b/.exec(e.head) || [, null])[1];
    if (titleSev && titleSev !== sev) p(`DW-${e.id}: the title says ${titleSev}, the metadata line says ${sev}`);

    if (checked === 'never') dwStats.never++;
    if (trigger === 'none') dwStats.noTrigger++;
  }

  // ---- T ----
  const t = splitEntries(tText, T_ENTRY);
  const tLive = t.entries.filter((e) => !e.resolved);
  const tStats = { live: tLive.length, retired: t.entries.length - tLive.length, notInForce: 0 };

  const seenT = new Map();
  for (const e of t.entries) {
    if (seenT.has(e.id)) p(`T-${e.id}: defined twice (lines ${seenT.get(e.id)} and ${e.line})`);
    seenT.set(e.id, e.line);

    const status = e.lines.find((l) => /^\*\*Status:\*\*/.test(l));
    if (!status) { p(`T-${e.id}: no status line (DOC_RULES rule 12)`); continue; }
    const m = T_STATUS.exec(status);
    if (!m) { p(`T-${e.id}: status line is malformed: ${status.trim().slice(0, 90)}`); continue; }
    const [, state, area, decided] = m;

    if (!AREAS.includes(area)) p(`T-${e.id}: area "${area}" is not one of ${AREAS.join('/')}`);
    if (decided !== 'unrecorded' && !DATE.test(decided)) p(`T-${e.id}: decided "${decided}" must be a date or "unrecorded"`);

    const retiring = /^(reversed|superseded by)\b/.test(state);
    if (retiring && !e.resolved) {
      p(`T-${e.id}: status is "${state}" but the entry is still in the live body. A trade-off that no longer describes the product moves under "## Resolved", keeping its id and its text — a live section that asserts something untrue is worse than no section.`);
    }
    if (!retiring && e.resolved) {
      p(`T-${e.id}: sits under "## Resolved" but its status is "${state}", which says it still applies.`);
    }
    if (!retiring && state !== 'in force' && !/^narrowed\b/.test(state)) {
      p(`T-${e.id}: status "${state}" is not one of: in force / narrowed <date> / reversed <date> / superseded by <what> <date>`);
    }
    if (!e.resolved && state !== 'in force') tStats.notInForce++;
  }

  // ---- citations resolve ----
  const defined = new Set([
    ...dwOpen.map((e) => `DW-${e.id}`),
    ...[...dwResolved].map((i) => `DW-${i}`),
    ...t.entries.map((e) => `T-${e.id}`),
    ...[...resolvedIds(tText, 'T')].map((i) => `T-${i}`),
  ]);
  for (const id of citedIds) {
    if (!defined.has(id) && !NEXT_FREE.has(id)) {
      p(`${id} is cited somewhere but is defined nowhere — an id must retire, never dangle.`);
    }
  }

  return { problems, dwStats, tStats, defined };
}

// ---------------------------------------------------------------- index generation

const shorten = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/**
 * The title out of an entry's first line. An entry is one markdown list item whose body starts
 * on the same line, so the title has to be cut off at its own closing `**` — taking the whole
 * line puts the first sentence of the argument into the index, which is what it did on the
 * first run. The cut is "the first `**` followed by whitespace": a bold span INSIDE a title is
 * followed by punctuation (`**language pair**,` in DW-69), and a bold span in the body only
 * ever appears after the title has closed.
 */
export function titleOf(head) {
  let i = head.indexOf('**', head.indexOf('**') + 2);
  while (i !== -1) {
    const after = head[i + 2];
    if (after === undefined || /\s/.test(after)) { head = head.slice(0, i); break; }
    i = head.indexOf('**', i + 2);
  }
  return head
    .replace(/^- \*\*`?DW-\d+`?\s*[—-]\s*/, '')
    .replace(/\s*\((HIGH|MEDIUM-HIGH|MEDIUM|LOW-MED|LOW)\b[^)]*\)/g, '')
    .replace(/\*\*/g, '').replace(/\*/g, '').replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.:]$/, '');
}

function dwIndexBlock(dwText) {
  const { entries } = splitEntries(dwText, DW_ENTRY);
  const open = entries.filter((e) => !e.resolved).map((e) => {
    const meta = e.lines.find((l) => /^\s{2}—\s`/.test(l)) || '';
    const m = DW_META.exec(meta) || [];
    return { id: e.id, sev: m[1], trigger: m[2], area: m[3], checked: m[5], title: titleOf(e.head) };
  });
  const rank = (s) => SEVERITIES.indexOf(s);
  const sorted = [...open].sort((a, b) => rank(a.sev) - rank(b.sev) || a.id - b.id);
  const readFirst = sorted.filter((e) => rank(e.sev) <= 2);
  const never = open.filter((e) => e.checked === 'never').length;
  const noTrigger = open.filter((e) => e.trigger === 'none').length;

  const counts = {};
  for (const e of open) {
    counts[e.area] = counts[e.area] || {};
    counts[e.area][e.sev] = (counts[e.area][e.sev] || 0) + 1;
  }

  const L = [];
  L.push('## Read this first');
  L.push('');
  L.push(`**${open.length} open items.** Everything at \`MEDIUM\` and above is below, worst first — that table is the answer to "what should we fix next", and it is meant to be readable in under a minute. Everything else is reachable through the trigger sections that follow and through the \`area\` field.`);
  L.push('');
  L.push('| id | severity | area | trigger | last checked against the code |  |');
  L.push('|---|---|---|---|---|---|');
  for (const e of readFirst) {
    L.push(`| **DW-${e.id}** | \`${e.sev}\` | \`${e.area}\` | \`${e.trigger}\` | ${e.checked === 'never' ? '**never**' : e.checked} | ${shorten(e.title, 96)} |`);
  }
  L.push('');
  L.push(`**How much of this register has been re-read against the code:** ${open.length - never} of ${open.length} entries carry a verification date; **${never} have never been re-checked since the day they were written**. That is not an accusation, it is the number this file could not produce before — a stale entry looks exactly like a live one, and \`checked\` is the only thing that tells them apart. **${noTrigger}** entries record no trigger at all, and are collected in their own section for that reason.`);
  L.push('');
  L.push('| area | ' + SEVERITIES.join(' | ') + ' | total |');
  L.push('|---|' + SEVERITIES.map(() => '---').join('|') + '|---|');
  for (const area of Object.keys(counts).sort()) {
    const row = SEVERITIES.map((s) => counts[area][s] || '');
    const total = Object.values(counts[area]).reduce((a, b) => a + b, 0);
    L.push(`| \`${area}\` | ${row.join(' | ')} | ${total} |`);
  }
  return L.join('\n');
}

const AREA_TITLE = {
  capture: 'Capture, subtitles and timing',
  navigation: 'Navigation and replay',
  sync: 'Sync, storage and the card deck',
  auth: 'Accounts, sessions and profile',
  billing: 'Money — subscription, limits, Stripe',
  translate: 'Translation',
  analytics: 'Analytics',
  backend: 'The backend boundary',
  'browser-build': 'Browser support and the build',
  ui: 'Interface, review and the surfaces',
  harness: 'Test harness',
  process: 'Process and tooling',
};

function tIndexBlock(tText) {
  const { entries } = splitEntries(tText, T_ENTRY);
  const live = entries.filter((e) => !e.resolved).map((e) => {
    const status = e.lines.find((l) => /^\*\*Status:\*\*/.test(l)) || '';
    const m = T_STATUS.exec(status) || [];
    return { id: e.id, state: m[1], area: m[2] };
  });
  const retired = entries.length - live.length;
  const resolvedShort = [...resolvedIds(tText, 'T')].length;

  const L = [];
  L.push('## Index — by subsystem');
  L.push('');
  L.push(`**${live.length} trade-offs in the body, ${resolvedShort} retired.** Find the subsystem you are about to change, read its rows, and check the status before believing any of them.`);
  L.push('');
  L.push('| subsystem | trade-offs |');
  L.push('|---|---|');
  for (const area of AREAS) {
    const g = live.filter((e) => e.area === area).sort((a, b) => a.id - b.id);
    if (!g.length) continue;
    L.push(`| **${AREA_TITLE[area]}** (\`${area}\`) | ${g.map((e) => `[T-${e.id}](#t-${e.id})`).join(' · ')} |`);
  }
  L.push('');
  const notInForce = live.filter((e) => e.state !== 'in force').sort((a, b) => a.id - b.id);
  L.push(`**Not simply "in force" — read the status before citing these ${notInForce.length}:** ${notInForce.map((e) => `T-${e.id} (${e.state})`).join(' · ')}.`);
  void retired;
  return L.join('\n');
}

/**
 * Splice a freshly generated index between the markers, in the line ending the file already uses.
 *
 * The line ending is not a detail here. Git checks these files out with CRLF on Windows and LF on
 * Linux, so a version of this that always emitted `\n` compared a generated `\n` block against a
 * stored `\r\n` one and declared the index stale on **every** run — on Lev's machine only, while
 * CI stayed green, which is the same Windows-versus-Linux asymmetry the register already records
 * for `pnpm --filter '*'`, inverted. A guard that is wrong is worse than no guard (`DEV_RULES.md`
 * §12.1): it fires on the normal path and teaches everyone to ignore it. Found immediately after
 * the merge, on the first run from the trunk.
 */
export function replaceIndex(text, block) {
  const s = text.indexOf(INDEX_START);
  const e = text.indexOf(INDEX_END);
  if (s === -1 || e === -1) throw new Error('index markers not found');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const head = text.slice(0, s);
  const tail = text.slice(e);
  // the marker line ends with the file's own newline, whose `\r` must not be swallowed into it
  const startLine = text.slice(s, text.indexOf('\n', s)).replace(/\r$/, '');
  const body = block.split('\n').join(eol);
  return `${head}${startLine}${eol}${eol}${body}${eol}${eol}${tail}`;
}

// ---------------------------------------------------------------- cli

function repoCitations() {
  const files = execSync('git ls-files', { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').map((s) => s.trim()).filter(Boolean);
  const binary = /\.(png|jpg|jpeg|gif|zip|ico|woff2?|ttf|pdf)$/i;
  const out = new Set();
  for (const f of files) {
    if (binary.test(f)) continue;
    let body;
    try { body = readFileSync(join(REPO, f), 'utf8'); } catch { continue; }
    for (const id of citedIn(body)) out.add(id);
  }
  return out;
}

function main() {
  const write = process.argv.includes('--write');
  let dwText = readFileSync(join(REPO, DW_PATH), 'utf8');
  let tText = readFileSync(join(REPO, T_PATH), 'utf8');

  if (write) {
    dwText = replaceIndex(dwText, dwIndexBlock(dwText));
    tText = replaceIndex(tText, tIndexBlock(tText));
    writeFileSync(join(REPO, DW_PATH), dwText, 'utf8');
    writeFileSync(join(REPO, T_PATH), tText, 'utf8');
    console.log('index blocks regenerated in both registers');
  }

  const { problems, dwStats, tStats } = checkRegisters({ dwText, tText, citedIds: repoCitations() });

  // a stale index is a problem in itself — it is read as current
  if (!write) {
    if (replaceIndex(dwText, dwIndexBlock(dwText)) !== dwText) problems.push(`${DW_PATH}: the generated index is out of date — run \`node scripts/registers.mjs --write\``);
    if (replaceIndex(tText, tIndexBlock(tText)) !== tText) problems.push(`${T_PATH}: the generated index is out of date — run \`node scripts/registers.mjs --write\``);
  }

  console.log(`DW: ${dwStats.open} open · ${dwStats.never} never re-checked against the code · ${dwStats.noTrigger} with no trigger recorded`);
  console.log(`T:  ${tStats.live} in the body (${tStats.notInForce} not simply "in force") · ${tStats.retired} retired in full`);

  if (problems.length) {
    console.error(`\nregisters: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log('registers: ok');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
