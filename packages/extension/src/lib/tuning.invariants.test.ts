// THE COUPLINGS (DD-38). This file has exactly one charter, and it is one sentence:
//
//     every pair of numbers in this repository that must agree, and nothing else.
//
// Not a general test of `tuning.ts` — a value being 400 rather than 300 is a matter of
// taste and belongs to whoever turns the knob. What lives here is only the relations: the
// pairs where turning ONE of two numbers, on its own, produces a product that is wrong.
//
// WHY A TEST AND NOT SOMETHING ELSE. A comment does not fail. A module-load assertion
// would throw at import time in a content script, which means the extension does not
// mount — a catastrophic response to a tuning mistake. A derivation (`B = A + slack`)
// would be a lie wherever the two numbers were genuinely chosen on their own merits,
// which is most of them. A test fails in CI, on the knob turn that breaks it, and names
// the file and the constant.
//
// WHAT THIS CANNOT DO, said out loud. Some assertions match SOURCE TEXT, because the
// other half of the pair is a CSS declaration or a literal inside an entrypoint that
// cannot be imported. Reformatting a declaration one of those watches WILL break this
// file. That is a loud failure with the path and the constant in the message, and it is
// the trade being made deliberately: a test that occasionally cries wolf over whitespace,
// in exchange for a coupling that cannot silently rot. It also cannot see computed
// values, only literals — which is why every number it reads is written as a literal
// today and must stay that way.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  SETTLE_TIMEOUT_MS,
  NO_SUBS_SETTLE_MS,
  DEGRADED_SETTLE_MS,
  MAX_TRANSCRIPT_CUES,
  MAX_TRANSCRIPT_WORDS,
  MIN_CUE_WORDS,
  MAX_CUE_WORDS,
  REPLAY_MIN_PLAY_SEC,
  REPLAY_END_GUARD_SEC,
} from './tuning'

// --- reading source as text ---------------------------------------------------------
// Vitest runs with `packages/extension` as the working directory (the precedent is
// `shadow-selection.acceptance.test.ts`), so every path below is relative to it — which
// is how the backend is reachable at all.

const TUNING = 'src/lib/tuning.ts'

function read(rel: string): string {
  try {
    return readFileSync(join(process.cwd(), rel), 'utf8')
  } catch (err) {
    throw new Error(
      `could not read ${rel} — this test reads it as source text; if the file moved, ` +
        `update the path here. (${String(err)})`,
    )
  }
}

/**
 * The file with comments removed — block and whole-line — so nothing below can ever
 * match PROSE about a value instead of the value.
 *
 * THIS IS NOT DEFENSIVE TIDINESS, IT IS A BUG THIS FILE ALREADY HAD. The first version
 * of the alarm-period guard matched `periodInMinutes:\s*(\d+)` against raw source and
 * hit the sentence four lines above the call rather than the call, so it verified a
 * comment and never verified the code. Every matcher here now reads code only, and the
 * same rule holds for CSS: a commented-out `bottom: 90px` must not be counted as a
 * live declaration.
 *
 * Line-anchored for `//` (so a `https://…` inside a string is untouched); the precedent
 * for both rules is `shadow-selection.acceptance.test.ts`.
 *
 * LINE COUNT IS PRESERVED — a removed block comment leaves its newlines behind — so any
 * line number this file reports still points at the real line in the real file.
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''))
    .replace(/^([ \t]*)\/\/.*$/gm, '$1')
}

/** A file's EXECUTABLE text — what every value matcher below is allowed to see. */
function readCode(rel: string): string {
  return stripComments(read(rel))
}

/**
 * Evaluate the small arithmetic a constant declaration is allowed to be written as
 * (`60_000`, `16 * 1024`, `5 * 60 * 1000`). Deliberately not `eval`: only digits,
 * underscores, `*`, `+` and spaces are accepted, so nothing here can execute source.
 */
function evalArithmetic(expr: string, where: string): number {
  if (!/^[\d_ *+]+$/.test(expr)) {
    throw new Error(`${where}: expected a plain numeric literal, found \`${expr}\``)
  }
  return expr
    .split('+')
    .map((term) =>
      term
        .split('*')
        .map((f) => Number(f.replace(/_/g, '').trim()))
        .reduce((a, b) => a * b, 1),
    )
    .reduce((a, b) => a + b, 0)
}

/**
 * The value of a `const NAME = <literal arithmetic>` declaration, read as text.
 *
 * Anchored to the START of a line (indentation and `export` allowed) and required to
 * appear EXACTLY ONCE. Both rules exist so the declaration cannot be impersonated: an
 * unanchored pattern would happily match `foo.BASE_BACKOFF_MS = 1` or a second
 * declaration in a different scope, and comments are gone before we get here.
 */
function readNumericConst(rel: string, name: string): number {
  const found = [
    ...readCode(rel).matchAll(
      new RegExp(
        String.raw`^[ \t]*(?:export[ \t]+)?const[ \t]+${name}[ \t]*(?::[ \t]*number[ \t]*)?=[ \t]*([\d_ *+]+)`,
        'gm',
      ),
    ),
  ]
  if (found.length !== 1) {
    throw new Error(
      `${rel}: expected EXACTLY ONE \`const ${name} = <number>\` declaration, found ` +
        `${found.length}. Zero means it was renamed, moved, or rewritten as something ` +
        `other than a plain literal — this coupling can only be checked while both ` +
        `halves are literals (DD-38), so re-point this test rather than let it pass. ` +
        `More than one means two values could disagree.`,
    )
  }
  return evalArithmetic(found[0][1], `${rel} → ${name}`)
}

/**
 * Every match of `re`'s first capture group, as numbers, with a loud empty case.
 * Reads CODE ONLY, so a commented-out declaration is never counted.
 */
function readAllNumbers(rel: string, re: RegExp, what: string): number[] {
  const found = [...readCode(rel).matchAll(re)].map((m) => Number(m[1]))
  if (found.length === 0) {
    throw new Error(
      `${rel}: found no \`${what}\` declaration. The strip geometry is coupled to its ` +
        `skeleton by TEXT (DD-38) — if the CSS was reformatted or renamed, fix this ` +
        `matcher; if the value genuinely moved, move it on BOTH sides.`,
    )
  }
  return found
}

const REEL = 'src/components/redesign/SubtitleReel.vue'
const SKELETON = 'src/components/redesign/SubtitleSkeleton.vue'

// ------------------------------------------------------------------------------------

describe('tuning.ts stays safe to import from anywhere', () => {
  // A hard property, not a habit: the tuning home is imported by content scripts, the
  // background worker and the SFCs alike. One import in it is one dependency edge into
  // every one of those, and the first side effect anybody adds behind that edge runs in
  // all of them.
  it('imports nothing, so it can carry no side effects into any entrypoint', () => {
    // Code only, and line numbers preserved: the file's own header PROSE talks about
    // imports at length, and prose must not be able to fail this — nor to satisfy it.
    const offenders = readCode(TUNING)
      .split('\n')
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      .filter((l) => /^import\b|^export\s+.*\bfrom\b/.test(l.line))

    expect(
      offenders,
      `${TUNING} must have ZERO import statements and re-export nothing (DD-38): ` +
        offenders.map((o) => `line ${o.n}: ${o.line}`).join(' | '),
    ).toEqual([])
  })
})

describe('waiting for YouTube to settle: the backstop outlasts both notice graces', () => {
  // If a grace ever reached past the settle ceiling, the extension would have mounted and
  // the notice would fire against a page that had already given up waiting — the user
  // reads "Subtitles not detected." on a video whose player simply arrived late.
  it('SETTLE_TIMEOUT_MS is above NO_SUBS_SETTLE_MS', () => {
    expect(
      SETTLE_TIMEOUT_MS,
      `${TUNING} §6: SETTLE_TIMEOUT_MS (${SETTLE_TIMEOUT_MS}) must stay ABOVE ` +
        `NO_SUBS_SETTLE_MS (${NO_SUBS_SETTLE_MS}) — the settle backstop has to outlast ` +
        `the grace that lets the "no subtitles" notice speak.`,
    ).toBeGreaterThan(NO_SUBS_SETTLE_MS)
  })

  it('SETTLE_TIMEOUT_MS is above DEGRADED_SETTLE_MS', () => {
    expect(
      SETTLE_TIMEOUT_MS,
      `${TUNING} §6: SETTLE_TIMEOUT_MS (${SETTLE_TIMEOUT_MS}) must stay ABOVE ` +
        `DEGRADED_SETTLE_MS (${DEGRADED_SETTLE_MS}) — same reason as NO_SUBS_SETTLE_MS.`,
    ).toBeGreaterThan(DEGRADED_SETTLE_MS)
  })
})

describe('the transcript caps cannot flip the per-word discriminator', () => {
  // `perWord` decides whether the strip draws a karaoke pill. It is a statement about the
  // TRACK, and the store's caps must never be the thing that decides it — which is what
  // would happen if the two ceilings ever came close enough to cross on a long video.
  it('MAX_TRANSCRIPT_WORDS is many times MAX_TRANSCRIPT_CUES', () => {
    const ratio = MAX_TRANSCRIPT_WORDS / MAX_TRANSCRIPT_CUES
    expect(
      ratio,
      `${TUNING} §5: MAX_TRANSCRIPT_WORDS (${MAX_TRANSCRIPT_WORDS}) must stay far above ` +
        `MAX_TRANSCRIPT_CUES (${MAX_TRANSCRIPT_CUES}) — the comment claims ~8×, this ` +
        `pair is at ${ratio}×. Bring them closer and the CAPS start deciding whether a ` +
        `track reads as per-word.`,
    ).toBeGreaterThanOrEqual(8)
  })
})

describe('line segmentation: the floor is under the ceiling', () => {
  it('MIN_CUE_WORDS is below MAX_CUE_WORDS', () => {
    expect(
      MIN_CUE_WORDS,
      `${TUNING} §4: MIN_CUE_WORDS (${MIN_CUE_WORDS}) must stay BELOW MAX_CUE_WORDS ` +
        `(${MAX_CUE_WORDS}) — a floor at or above the ceiling means the segmenter only ` +
        `ever force-breaks, and no line ever ends on a pause or on punctuation.`,
    ).toBeLessThan(MAX_CUE_WORDS)
  })
})

describe('replay: a one-word selection still plays', () => {
  // This is the pair with the most direct user consequence in the file. The guard pulls
  // the pause point BACK from the end; the minimum push it FORWARD from the start. If the
  // guard ever won, pressing "play again" on a short word would pause on frame 1 and the
  // person would hear nothing at all.
  it('REPLAY_MIN_PLAY_SEC is above REPLAY_END_GUARD_SEC', () => {
    expect(
      REPLAY_MIN_PLAY_SEC,
      `${TUNING} §3: REPLAY_MIN_PLAY_SEC (${REPLAY_MIN_PLAY_SEC}) must stay ABOVE ` +
        `REPLAY_END_GUARD_SEC (${REPLAY_END_GUARD_SEC}) — otherwise a very short ` +
        `selection pauses before it plays and "play again" is silent.`,
    ).toBeGreaterThan(REPLAY_END_GUARD_SEC)
  })
})

describe('the translation retry lands on the wake-up that carries it', () => {
  // NEITHER of these is a knob, which is why neither lives in tuning.ts: the alarm period
  // is a PLATFORM FLOOR (Chrome MV3 clamps sub-minute) and the backoff base exists only
  // to land on the next wake-up. Publishing them as knobs would advertise a choice
  // nobody has. The relation is real all the same, so it is checked here.
  const RETRY = 'src/lib/translation/retry-pending.ts'
  const BACKGROUND = 'src/entrypoints/background.ts'

  it('BASE_BACKOFF_MS equals the alarm period', () => {
    const base = readNumericConst(RETRY, 'BASE_BACKOFF_MS')
    const src = readCode(BACKGROUND)

    // ANCHORED TO THE CALL, AND TO THIS ALARM'S NAME — deliberately, and the earlier
    // version of this test is why the sentence is here. A bare `/periodInMinutes:\s*(\d+)/`
    // matched the PROSE four lines above the call ("periodInMinutes:1 is the portable
    // minimum — Chrome MV3 clamps sub-minute"), so the guard read a comment and never
    // read the code: changing the real alarm left it green, and changing only the comment
    // made it fail. It passed only because every number in that file happens to be 1.
    //
    // The name matters as much as the call: this file arms THREE alarms
    // (TRANSLATION_RETRY_ALARM, SYNC_ALARM, ANALYTICS_ALARM), and an unanchored pattern
    // would silently follow line order to whichever came first.
    const found = [
      ...src.matchAll(
        /alarms\.create\(\s*TRANSLATION_RETRY_ALARM\s*,\s*\{\s*periodInMinutes:\s*(\d+)\s*\}/g,
      ),
    ]

    // Exactly one, not "at least one": two `create` calls for this alarm would mean two
    // periods could disagree, and a match count of zero means the call was renamed or
    // reshaped — in which case this test must be re-pointed rather than quietly pass.
    expect(
      found.length,
      `${BACKGROUND}: expected EXACTLY ONE ` +
        `\`alarms.create(TRANSLATION_RETRY_ALARM, { periodInMinutes: <n> })\`, found ` +
        `${found.length}. Zero means the call was renamed or reshaped and this guard is ` +
        `now reading nothing — re-point it. More than one means two periods could ` +
        `disagree. This is matched as source text because an entrypoint cannot be ` +
        `imported; a comment must never be able to satisfy it.`,
    ).toBe(1)

    const periodMs = Number(found[0][1]) * 60_000
    expect(
      base,
      `${RETRY} → BASE_BACKOFF_MS (${base} ms) must equal the alarm period in ` +
        `${BACKGROUND} (periodInMinutes: ${found[0][1]} → ${periodMs} ms). A backoff ` +
        `shorter than the wake-up is a retry nothing ever runs; longer, and the first ` +
        `retry silently waits an extra minute.`,
    ).toBe(periodMs)
  })
})

describe('the analytics drain fits inside what the backend will accept', () => {
  // A client/server SIZE CONTRACT, whose correctness lives in another package. Its right
  // long-term home is `shared/` (DD-10) — a real change to `app.ts` that no track has
  // owned yet, so this test is the floor until then, and this comment is the record of
  // why. `MAX_DRAIN_BODY_BYTES` deliberately does NOT move into tuning.ts: it is not a
  // knob, it is one half of a bound.
  const DRAIN = 'src/lib/analytics/drain.ts'
  const BACKEND_APP = '../backend/src/app.ts'

  it('MAX_DRAIN_BODY_BYTES is under the backend MAX_BODY_BYTES', () => {
    const client = readNumericConst(DRAIN, 'MAX_DRAIN_BODY_BYTES')
    const server = readNumericConst(BACKEND_APP, 'MAX_BODY_BYTES')
    expect(
      client,
      `${DRAIN} → MAX_DRAIN_BODY_BYTES (${client} bytes) must stay BELOW ` +
        `${BACKEND_APP} → MAX_BODY_BYTES (${server} bytes). Cross that line and every ` +
        `full batch is rejected by the server before it is parsed — with nothing in the ` +
        `extension to say so.`,
    ).toBeLessThan(server)
  })
})

describe('the skeleton occupies exactly the area the real strip will', () => {
  // The most user-visible coupling in the list, and the one with no compiler behind it:
  // if these drift the strip visibly JUMPS at the moment the skeleton hands over. The
  // alternative — a shared CSS custom property — means moving a value across a
  // shadow-root cascade, which this change cannot prove behaviour-preserving (the strip
  // e2e spec checks colours, not 124 pixels). So: no CSS changes, a text test instead.

  it('both sit the same distance above the control bar', () => {
    const reel = readAllNumbers(REEL, /bottom:\s*([\d.]+)px/g, 'bottom: <n>px')
    const skel = readAllNumbers(SKELETON, /bottom:\s*([\d.]+)px/g, 'bottom: <n>px')
    expect(
      skel,
      `${SKELETON} \`bottom\` (${skel.join(', ')}) must match ${REEL} \`bottom\` ` +
        `(${reel.join(', ')}) — a mismatch makes the strip jump vertically the instant ` +
        `the skeleton is replaced.`,
    ).toEqual(reel)
  })

  it('both are the same height', () => {
    const reel = readAllNumbers(REEL, /height:\s*([\d.]+)px/g, 'height: <n>px')
    const skel = readAllNumbers(SKELETON, /height:\s*([\d.]+)px/g, 'height: <n>px')
    expect(
      skel,
      `${SKELETON} \`height\` (${skel.join(', ')}) must match ${REEL} \`height\` ` +
        `(${reel.join(', ')}) — the placeholder has to occupy the exact band the real ` +
        `strip will.`,
    ).toEqual(reel)
  })

  it('both clamp to the same maximum width', () => {
    const reel = readAllNumbers(REEL, /max-width:\s*([\d.]+)%/g, 'max-width: <n>%')
    const skel = readAllNumbers(SKELETON, /max-width:\s*([\d.]+)%/g, 'max-width: <n>%')
    expect(
      skel,
      `${SKELETON} \`max-width\` (${skel.join(', ')}) must match ${REEL} \`max-width\` ` +
        `(${reel.join(', ')}) — otherwise the shimmer is wider or narrower than the text ` +
        `that replaces it.`,
    ).toEqual(reel)
  })

  it('the neighbour lines shrink by the same ratio in both', () => {
    const re = /--sa-strip-font,\s*17px\)\s*\*\s*(0\.72)\b/g
    const reel = readAllNumbers(REEL, re, 'calc(var(--sa-strip-font, 17px) * 0.72)')
    const skel = readAllNumbers(SKELETON, re, 'calc(var(--sa-strip-font, 17px) * 0.72)')
    expect(
      new Set(skel),
      `${SKELETON} draws its neighbour bars at ${[...new Set(skel)].join(', ')}× the ` +
        `current-line font while ${REEL} draws its neighbour LINES at ` +
        `${[...new Set(reel)].join(', ')}× — the placeholder bars would be the wrong ` +
        `size for the text that lands in them.`,
    ).toEqual(new Set(reel))
  })

  it("the skeleton's inter-line margin is exactly the reel's two half-gaps", () => {
    // The reel makes the gap out of a transparent border on EACH side of a line; the
    // skeleton, having no such border, states the whole gap as one margin. So this pair
    // is not equality but doubling, and it is the one relation here that a reader would
    // not guess from the numbers alone.
    const halves = readAllNumbers(
      REEL,
      /border-(?:top|bottom):\s*calc\(var\(--sa-strip-font,\s*17px\)\s*\*\s*([\d.]+)\)/g,
      'border-top/bottom: calc(var(--sa-strip-font, 17px) * <n>)',
    )
    const margins = readAllNumbers(
      SKELETON,
      /margin:\s*calc\(var\(--sa-strip-font,\s*17px\)\s*\*\s*([\d.]+)\)/g,
      'margin: calc(var(--sa-strip-font, 17px) * <n>)',
    )
    const half = halves[0]
    expect(
      new Set(halves),
      `${REEL}: the top and bottom transparent borders must be the same half-gap, ` +
        `found ${halves.join(', ')}.`,
    ).toEqual(new Set([half]))
    for (const margin of margins) {
      expect(
        margin,
        `${SKELETON} \`margin\` (${margin}em per side) must be exactly twice ${REEL}'s ` +
          `half-gap border (${half}em per side) — the reel builds the gap from two ` +
          `halves, the skeleton states it whole.`,
      ).toBeCloseTo(half * 2, 10)
    }
  })
})
