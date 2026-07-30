#!/usr/bin/env node
// prod-reports/ housekeeping — the retention rule, executable instead of remembered.
//
//   node scripts/prod-reports.mjs list     what is here, newest version first
//   node scripts/prod-reports.mjs prune    keep the two newest version folders, delete the rest
//   node scripts/prod-reports.mjs check    exit 1 if more than two version folders exist (CI)
//
// Rule and reasoning: prod-reports/README.md. Two versions is enough to ask "is this the
// same bug as last release" and few enough that the repo does not fill with images nobody
// opens again.

import { readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'prod-reports');
const KEEP = 2;

// Semver-ish sort: 1.0.10 is newer than 1.0.9, which a string sort gets backwards.
const rank = (v) => v.split('.').map(Number);
const newerFirst = (a, b) => {
  const [x, y] = [rank(a), rank(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? 0) - (x[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

const versions = () => {
  let entries = [];
  try {
    entries = readdirSync(DIR);
  } catch {
    return []; // folder not created yet — nothing to do, not an error
  }
  return entries
    .filter((name) => /^\d+(\.\d+)*$/.test(name) && statSync(join(DIR, name)).isDirectory())
    .sort(newerFirst);
};

const [cmd] = process.argv.slice(2);
const found = versions();

if (cmd === 'list') {
  if (!found.length) console.log('prod-reports: no version folders');
  for (const v of found) {
    const files = readdirSync(join(DIR, v)).filter((f) => f !== 'NOTES.md');
    console.log(`${v}  ${files.length} report(s)${found.indexOf(v) >= KEEP ? '  [prunable]' : ''}`);
  }

} else if (cmd === 'prune') {
  const stale = found.slice(KEEP);
  if (!stale.length) { console.log(`prod-reports: nothing to prune (${found.length} version folder(s), keeping ${KEEP})`); process.exit(0); }
  for (const v of stale) {
    rmSync(join(DIR, v), { recursive: true, force: true });
    console.log(`prod-reports: removed ${v}`);
  }
  console.log(`prod-reports: kept ${found.slice(0, KEEP).join(', ')}`);

} else if (cmd === 'check') {
  const stale = found.slice(KEEP);
  if (stale.length) {
    console.error(`prod-reports: ${stale.length} stale version folder(s) — ${stale.join(', ')}. Run \`node scripts/prod-reports.mjs prune\`.`);
    process.exit(1);
  }
  console.log(`prod-reports: ok (${found.length} version folder(s))`);

} else {
  console.error('usage: prod-reports <list|prune|check>');
  process.exit(1);
}
