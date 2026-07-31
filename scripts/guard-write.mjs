#!/usr/bin/env node
// PreToolUse hook for Edit/Write — refuses edits to files that are generated, not authored.
//
// DEV_RULES §6: the sprint index is generated on the trunk and never hand-edited; the story
// file's own `Status:` is the truth. Hand-editing the index produces a status that agrees
// with nothing and is discovered days later.
//
// Test it by hand:
//   echo '{"tool_input":{"file_path":"_bmad-output/implementation-artifacts/sprint-status.yaml"}}' | node scripts/guard-write.mjs

const GENERATED = [
  {
    match: /sprint-status\.ya?ml$/i,
    why: 'sprint-status.yaml is generated (DEV_RULES §6). Set `Status:` in the story file itself and regenerate with `node scripts/sprint-index.mjs` on the trunk.',
  },
];

let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let file = '';
try {
  file = JSON.parse(raw || '{}')?.tool_input?.file_path ?? '';
} catch {
  process.exit(0); // never block on a payload we failed to read
}
if (!file) process.exit(0);

const hit = GENERATED.find((rule) => rule.match.test(file.replaceAll('\\', '/')));
if (hit) {
  process.stderr.write(`BLOCKED by scripts/guard-write.mjs — ${hit.why}\n`);
  process.exit(2);
}
