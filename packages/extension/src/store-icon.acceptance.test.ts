/**
 * Acceptance tests for the bundled icon: it must be the artwork the Chrome Web Store shows, in
 * all four places Chrome draws an icon. Written 2026-08-06, after the storefront rework of
 * 2026-08-05 reached the store listing and never reached the bundle — so the store showed the
 * new mark while every user's browser showed the old one, for months, with nothing noticing.
 * The four files are `src/public/icon/{16,32,48,128}.png`, which is where WXT derives the
 * manifest's `icons` key from (DD-31).
 *
 * WRITTEN WITHOUT READING THE IMPLEMENTATION (DEV_RULES §13.6). Neither the diff that produced the
 * four PNGs nor the commit that carries them was opened. What IS read here — and has to be — is the
 * four image files themselves plus `docs/store/icon-128.png`: those are the subject under test, not
 * the implementation of it. The contract for the manifest half comes from `wxt.config.ts`'s own
 * comment on `action: {}` and from `docs/mvp/dd.md` DD-31.
 *
 * THE BUG THIS FILE EXISTS TO MAKE UNREPEATABLE. Lev replaced the storefront artwork and the
 * bundled icon kept the old `SA` mark for months. Nothing noticed, because nothing anywhere
 * compared the two — the store listing and `src/public/icon/` were two independent copies of one
 * fact, and only one of them was ever updated. Every assertion below is aimed at that shape of
 * failure rather than at coverage.
 *
 * WHY NO HASH LITERAL. The obvious way to pin an image in a test is to write its SHA-256 into the
 * test. That is the same defect one level down: the literal has to be re-typed by hand on the next
 * artwork change, so the test and the artwork become two copies of one fact and drift apart exactly
 * as the icon and the store listing did. Everything here is asserted between files that both live
 * in the repository, so a legitimate artwork change updates them together or fails loudly.
 *
 * WHY THIS FILE LIVES UNDER `src/`. `vitest.config.ts` has an explicit `include` allowlist —
 * `['src/**\/*.test.ts', 'wxt.config.test.ts']` — with no `--include` escape hatch, so a file
 * anywhere else is not merely unrun, it is invisible, and an invisible test is worse than no test.
 * `build-targets.acceptance.test.ts` sits here for the same reason and is the precedent this file
 * follows.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import config from '../wxt.config'

// ── where the files are ──────────────────────────────────────────────────────

const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))

/** The one directory WXT reads to build the manifest's `icons` key (wxt.config.ts, `action: {}`). */
const iconDir = join(packageRoot, 'src', 'public', 'icon')

/** The artwork the Chrome Web Store listing shows. The single source of truth for all of it. */
const storeIcon = join(repoRoot, 'docs', 'store', 'icon-128.png')

/** Every size the item is about, with the pixel dimensions the acceptance names for each. */
const DECLARED_SIZES = [16, 32, 48, 128] as const

const bundled = (size: number) => join(iconDir, `${size}.png`)

// ── reading a PNG, from the bytes, without trusting a library or a filename ──
//
// Nothing here uses an image library on purpose. The whole point of the item is that a filename
// said one thing and the bytes said another for months, so a check that believes `16.png` is 16
// pixels wide because it is called `16.png` proves precisely nothing. Every fact below comes out of
// the file's own header.

/** The 8 bytes every PNG starts with (PNG spec §5.2). A file that lacks them is not a PNG at all. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * The final chunk of a complete PNG: a zero-length `IEND` with its fixed CRC (PNG spec §11.2.5).
 * This is what separates "is a PNG" from "is a WHOLE PNG" — a file cut off halfway through a copy
 * still has a valid signature and a valid header, and Chrome draws nothing for it.
 */
const PNG_IEND = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

interface PngHeader {
  bytes: Buffer
  width: number
  height: number
  bitDepth: number
  colourType: number
  interlace: number
}

/**
 * Reads the header WXT and the browser will read. Width and height are big-endian uint32 at byte
 * offsets 16 and 20, which is only meaningful if the first chunk really is `IHDR` — the spec
 * requires that, so the type tag at offset 12 is checked rather than assumed. Getting this wrong
 * silently would mean reading two arbitrary numbers out of a compressed stream and calling them
 * dimensions.
 */
function readPngHeader(path: string): PngHeader {
  expect(existsSync(path), `${short(path)} does not exist — Chrome would draw its default puzzle piece`).toBe(true)
  const bytes = readFileSync(path)

  expect(
    bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    `${short(path)} does not start with the PNG signature — it is not a PNG, whatever it is called`,
  ).toBe(true)

  expect(
    bytes.length,
    `${short(path)} is ${bytes.length} bytes, too short to even hold a PNG header`,
  ).toBeGreaterThan(33)

  expect(
    bytes.toString('ascii', 12, 16),
    `${short(path)}'s first chunk is not IHDR, so the width and height at offsets 16 and 20 would be noise`,
  ).toBe('IHDR')

  // Truncation check. A half-written file is the failure that must be loud rather than shipped:
  // it installs, the manifest points at it, and the toolbar shows nothing.
  expect(
    bytes.subarray(bytes.length - 12).equals(PNG_IEND),
    `${short(path)} does not end with an IEND chunk — the file is truncated or still being written`,
  ).toBe(true)

  return {
    bytes,
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24]!,
    colourType: bytes[25]!,
    interlace: bytes[28]!,
  }
}

/** How many samples per pixel each PNG colour type stores (PNG spec §6.1). */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/**
 * Decodes the image to one number per pixel: perceived brightness multiplied by coverage, so a
 * transparent pixel reads as 0 exactly like a black one — which is what the eye sees against the
 * toolbar. Enough for the structural comparison below and nothing more; no colour management, no
 * gamma, no scaling.
 *
 * Deliberately hand-rolled rather than pulled from a dependency: this package has no image library,
 * and adding one to the extension's dev dependencies to check four icons is a worse trade than
 * thirty lines of the format's own spec. Interlaced, 16-bit and palette images are refused loudly
 * instead of being decoded wrongly — no export tool produces them for an extension icon, and a
 * decoder that quietly mis-reads one would make every assertion below meaningless.
 */
function decodeBrightness(png: PngHeader, path: string): Float64Array {
  const { width, height, bitDepth, colourType, interlace, bytes } = png

  expect(interlace, `${short(path)} is interlaced; this decoder reads only non-interlaced PNGs`).toBe(0)
  expect(bitDepth, `${short(path)} is ${bitDepth}-bit; this decoder reads only 8-bit samples`).toBe(8)
  expect(
    CHANNELS[colourType],
    `${short(path)} has PNG colour type ${colourType} (3 = palette), which this decoder does not read`,
  ).toBeDefined()
  expect(colourType, `${short(path)} is palette-indexed; this decoder does not read a PLTE table`).not.toBe(3)

  const channels = CHANNELS[colourType]!

  // Concatenate every IDAT chunk. Splitting the pixel stream across several is legal and common
  // (the 16/32/48 files here have one each, the 128 has one), so a reader that takes only the first
  // would decode a fraction of the image and report a length mismatch that means nothing.
  const parts: Buffer[] = []
  let offset = 8
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    if (type === 'IDAT') parts.push(bytes.subarray(offset + 8, offset + 8 + length))
    offset += 12 + length
    if (type === 'IEND') break
  }
  expect(parts.length, `${short(path)} carries no IDAT chunk, so it holds no pixels at all`).toBeGreaterThan(0)

  const stride = width * channels

  // Corruption inside the pixel stream makes zlib throw, and its own message is "incorrect data
  // check" — true, and no help at all to whoever is reading a red test run. Said in words here
  // instead, because a file in this state has a valid signature, a valid header and a valid IEND:
  // every cheap check passes and the browser still draws nothing.
  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(parts))
  } catch (cause) {
    throw new Error(
      `${short(path)} has a valid PNG header but its pixel data is corrupt and cannot be decompressed ` +
        `(${cause instanceof Error ? cause.message : String(cause)}). Chrome would draw nothing for it.`,
      { cause },
    )
  }

  // The strongest completeness check available without drawing the image: the compressed stream has
  // to expand to exactly one filter byte plus one row per declared scanline. A file whose header
  // claims 48×48 but carries 32×32 of pixels fails here, and it is the one corruption a signature
  // check and an IEND check both pass through.
  expect(
    raw.length,
    `${short(path)} declares ${width}×${height} but its pixel data expands to ${raw.length} bytes ` +
      `instead of ${height * (stride + 1)} — the header and the image disagree`,
  ).toBe(height * (stride + 1))

  // Undo the per-scanline filters (PNG spec §9.2). Straight from the specification's own formulae.
  const pixels = Buffer.alloc(height * stride)
  let read = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[read++]!
    const line = raw.subarray(read, read + stride)
    read += stride
    const cur = pixels.subarray(y * stride, y * stride + stride)
    const prev = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels]! : 0
      const b = prev[x]!
      const c = x >= channels ? prev[x - channels]! : 0
      const v = line[x]!
      let value: number
      switch (filter) {
        case 0:
          value = v
          break
        case 1:
          value = v + a
          break
        case 2:
          value = v + b
          break
        case 3:
          value = v + ((a + b) >> 1)
          break
        case 4: {
          const pa = Math.abs(b - c)
          const pb = Math.abs(a - c)
          const pc = Math.abs(a + b - 2 * c)
          value = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
          break
        }
        default:
          throw new Error(`${short(path)} scanline ${y} uses unknown PNG filter ${filter}`)
      }
      cur[x] = value & 0xff
    }
  }

  const grey = colourType === 0 || colourType === 4
  const hasAlpha = colourType === 4 || colourType === 6
  const out = new Float64Array(width * height)
  for (let i = 0; i < width * height; i++) {
    const p = i * channels
    const luma = grey
      ? pixels[p]!
      : 0.2126 * pixels[p]! + 0.7152 * pixels[p + 1]! + 0.0722 * pixels[p + 2]!
    const alpha = hasAlpha ? pixels[p + channels - 1]! / 255 : 1
    out[i] = luma * alpha
  }
  return out
}

// ── A1, first half: the bundled 128 IS the store's 128, byte for byte ────────

describe('A1 — the icon in the bundle is the artwork the store listing shows', () => {
  it('is byte-identical to docs/store/icon-128.png, so the two can never say different things again', () => {
    // The single assertion the whole item turns on, and the only one that could have caught the
    // original bug on the day it happened. Compared as bytes, not as a size and not as a stored
    // hash: two different images can share a byte count, and a hash written into this file would be
    // one more copy of the fact to forget to update.
    const store = readPngHeader(storeIcon).bytes
    const bundle = readPngHeader(bundled(128)).bytes

    expect(divergence(bundle, store)).toBeNull()
  })

  it('fails loudly if the store artwork itself goes missing, rather than quietly checking nothing', () => {
    // The comparison above has a base, and the base is a file someone can move or rename while
    // tidying `docs/store/`. If that ever happens this test must go red and say so, not skip.
    expect(
      existsSync(storeIcon),
      'docs/store/icon-128.png is the reference the bundled icon is compared against; without it ' +
        'nothing in this file checks that the bundle matches the storefront',
    ).toBe(true)
  })
})

// ── A1, second half: the three downscales are the right size ────────────────

describe('A1 — each bundled size really is the size its name claims', () => {
  for (const size of DECLARED_SIZES) {
    it(`draws ${size}.png at exactly ${size}×${size} pixels, read from the file's own header`, () => {
      // Read from the IHDR, never from the filename. Chrome picks the icon by the manifest key, not
      // by the image's real dimensions, so a 64×64 file sitting at `32.png` is used as the 32 and
      // rescaled by the browser — visibly soft, with nothing anywhere reporting a problem.
      const png = readPngHeader(bundled(size))
      expect(png.width, `${size}.png is ${png.width} pixels wide`).toBe(size)
      expect(png.height, `${size}.png is ${png.height} pixels tall`).toBe(size)
    })
  }

  it('holds exactly the four sizes and nothing else, because this directory IS the manifest', () => {
    // WXT derives the manifest's `icons` key from this directory's contents (wxt.config.ts's
    // comment on `action: {}` — the key is deliberately not written by hand anywhere). So a fifth
    // file appearing here silently adds a manifest entry, and a missing one silently removes a size
    // Chrome then has to invent by rescaling. The directory listing is the declaration.
    expect(readdirSync(iconDir).sort()).toEqual(['128.png', '16.png', '32.png', '48.png'])
  })

  it('gives every size a complete, decodable image — not a truncated or half-written file', () => {
    // Signature, IHDR, IEND and a pixel stream that expands to exactly the declared number of
    // scanlines. All four checks live in the readers above; this test is what runs them over all
    // four files, so a corrupt icon is a red test rather than a blank square in the toolbar.
    for (const size of DECLARED_SIZES) {
      const png = readPngHeader(bundled(size))
      expect(decodeBrightness(png, bundled(size)).length).toBe(size * size)
    }
  })
})

// ── A1: the three downscales are the SAME ARTWORK, not merely the right size ─
//
// The dimension checks above would all pass on the exact bug this item fixes, one level down:
// refresh `128.png` from the store, leave 16/32/48 as the old `SA` mark, and the store listing and
// the toolbar disagree again while every test stays green. So the three small files have to be tied
// to the storefront artwork too, and they cannot be tied to it by bytes — they are downscales.
//
// WHAT IS COMPARED, AND WHY IT IS NOT A FUDGE FACTOR. Each image is reduced to an 8×8 grid of
// average brightness and compared against the same grid taken from the store's 128 — then scored by
// correlation, which measures whether the light and dark regions fall in the same PLACES, and
// ignores overall brightness and contrast. That last property is what makes the check stable: a
// re-export through a different downscaler, or one that averages in linear light instead of sRGB,
// shifts every block's level together and would break an absolute comparison while leaving the
// layout — and therefore this score — intact.
//
// The margin was measured on these files rather than guessed. Same artwork scores 0.9967 (16),
// 0.9995 (32) and 0.9998 (48). Rearrangements of the same ink — the 128 mirrored, flipped, rotated,
// or shifted by 8 pixels — score between 0.42 and 0.82. And the measurement that matters most,
// because it is this item's actual bug rather than a synthetic one: the retired `SA` mark, scored
// against the new store 128, comes out at 0.32 (16), 0.30 (32) and 0.29 (48). The threshold sits at
// 0.93, with the nearest legitimate score 0.067 above it and the nearest illegitimate one 0.11
// below.
//
// WHAT IT CANNOT SEE, stated plainly so nobody mistakes it for more than it is: it does not know
// what the picture is. It would pass a different drawing that happens to put its ink in the same
// places, and it says nothing at all about whether the 16×16 is legible. It is also blind to level
// by construction — correlation is invariant to scale, so an export that came out uniformly faded or
// grey-on-grey scores the identical 0.9968 and passes. That blindness is not fixable here without
// giving up the property the check is built on: a legitimate re-export through a linear-light
// downscaler moves mean brightness to 0.62 of the reference and the opposite gamma error moves it to
// 1.61, which straddles the faded-export range, so no absolute brightness band separates the two.
// All three of these are eyes-on judgements and are on the manual check-list.
//
// IF THIS CHECK EVER GOES RED, THERE ARE EXACTLY TWO CAUSES, AND ONLY ONE OF THEM IS A BUG.
// (1) The artwork was changed and the four bundled files were not all regenerated from the master —
//     the bug, and the reason this file exists. Regenerate them; the score returns to ~0.997.
// (2) A size was deliberately given its OWN drawing. This is a real, already-anticipated change:
//     `batch/fresh-install`'s Q1 records that if the 16 px reads as a dark blob in the toolbar, the
//     answer is a separate simplified glyph for 16/32. A simplified glyph is a different picture, so
//     it scores 0.44–0.79 and this check fails — correctly, but with a message that describes cause
//     (1).
// The wrong response to (2) is to lower SAME_ARTWORK_THRESHOLD, because that also blinds the check
// to cause (1): the retired mark scored 0.29, so every step down walks toward letting the original
// bug back through. The right response is to drop that size out of SIZES_TIED_TO_THE_STORE_128
// below, which forces whoever does it to say in writing which size stopped being a downscale and
// why, and leaves the remaining sizes guarded at full strength.

const GRID = 8
const SAME_ARTWORK_THRESHOLD = 0.93

/**
 * The sizes that are downscales of the store's 128 and are therefore held to it by shape.
 *
 * Every size is on this list today. A size leaves it ONLY by acquiring its own drawing (Q1's
 * simplified-glyph fallback), and leaving it costs that size its tie to the storefront — so the
 * removal needs a stated reason here, and the size's own dimension check above keeps running either
 * way. Removing a size to make a red test green without such a reason is reintroducing this item's
 * bug.
 */
const SIZES_TIED_TO_THE_STORE_128 = [16, 32, 48] as const

/** Average brightness over each cell of a GRID×GRID division of the image. */
function brightnessGrid(pixels: Float64Array, size: number, path: string): number[] {
  // Integer cell boundaries only. With a grid that does not divide the image evenly the cells cover
  // different numbers of pixels at each scale, which alone drops a same-artwork score from 0.997 to
  // 0.955 — noise that looks exactly like a real difference. 8 divides 16, 32, 48 and 128; a size
  // it does not divide has to be a deliberate decision, not a silent degradation.
  expect(
    size % GRID,
    `${short(path)} is ${size} pixels, which ${GRID} does not divide — the comparison grid would ` +
      `cover different areas at different scales and the score would stop meaning anything`,
  ).toBe(0)

  const cell = size / GRID
  const cells: number[] = []
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      let total = 0
      for (let y = gy * cell; y < (gy + 1) * cell; y++) {
        for (let x = gx * cell; x < (gx + 1) * cell; x++) total += pixels[y * size + x]!
      }
      cells.push(total / (cell * cell))
    }
  }
  return cells
}

/** Pearson correlation: 1 when the two grids vary together, 0 when unrelated. */
function correlation(a: number[], b: number[]): number {
  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length
  const ma = mean(a)
  const mb = mean(b)
  let covariance = 0
  let varianceA = 0
  let varianceB = 0
  for (let i = 0; i < a.length; i++) {
    covariance += (a[i]! - ma) * (b[i]! - mb)
    varianceA += (a[i]! - ma) ** 2
    varianceB += (b[i]! - mb) ** 2
  }
  // Zero variance means a flat image — every cell the same brightness. That is a blank, all-black
  // or fully transparent placeholder of the correct dimensions, which passes every other check in
  // this file, so it is named here rather than left to divide by zero and return NaN.
  expect(varianceA, 'one of the icons is a single flat colour — it has no artwork in it at all').toBeGreaterThan(0)
  expect(varianceB, 'the store artwork is a single flat colour, which cannot be right').toBeGreaterThan(0)
  return covariance / Math.sqrt(varianceA * varianceB)
}

describe('A1 — the small icons are downscales of the store artwork, not leftovers of an older mark', () => {
  const reference = () => {
    const png = readPngHeader(storeIcon)
    return brightnessGrid(decodeBrightness(png, storeIcon), png.width, storeIcon)
  }

  for (const size of SIZES_TIED_TO_THE_STORE_128) {
    it(`puts ${size}.png's light and dark areas where the store's 128 puts them`, () => {
      const png = readPngHeader(bundled(size))
      const score = correlation(brightnessGrid(decodeBrightness(png, bundled(size)), png.width, bundled(size)), reference())

      expect(
        score,
        `${size}.png scores ${score.toFixed(4)} against docs/store/icon-128.png, below the ${SAME_ARTWORK_THRESHOLD} ` +
          `floor. The same artwork scores above 0.995; the retired SA mark scored 0.29–0.32. Two things ` +
          `produce this, and only the first is a bug:\n` +
          `  1. the artwork changed and ${size}.png was not regenerated from docs/store/icon-source.png — ` +
          `re-cut it from the 534 master (never from the 128) and the score returns to ~0.997;\n` +
          `  2. ${size}.png was deliberately given its own simplified drawing (Q1's fallback for a 16 px ` +
          `that reads as a blob) — then remove ${size} from SIZES_TIED_TO_THE_STORE_128 with the reason ` +
          `written beside it.\n` +
          `Do NOT lower SAME_ARTWORK_THRESHOLD: the retired mark sits at 0.29, so every step down walks ` +
          `back toward shipping it again.`,
      ).toBeGreaterThan(SAME_ARTWORK_THRESHOLD)
    })
  }
})

// ── A1: the manifest half — the four sizes reach the browser, and only those ─

describe('A1 — the manifest points Chrome at these four files and declares them in one place only', () => {
  const manifestFor = async (browser: string) => {
    // Same guard as the two existing manifest suites: `manifest` is legally an object in WXT and is
    // a function here on purpose. If it is ever flattened, every assertion below stops testing
    // anything, so that is an explicit failure rather than a cast.
    if (typeof config.manifest !== 'function') {
      throw new Error('wxt.config.ts must keep `manifest` as a function — see its own comment on why')
    }
    return (await config.manifest({
      mode: 'production',
      command: 'build',
      browser,
      manifestVersion: 3,
    })) as Record<string, unknown>
  }

  it('declares no default_icon under `action`, so the four files have exactly one definition site', async () => {
    // DD-31 and wxt.config.ts's own comment: `action` is an empty object deliberately. The browser
    // falls back to the top-level `icons` for the toolbar, so naming the same four files under
    // `action.default_icon` would be a second place to update — and the first place someone updates
    // only one of the two. That is the identical shape of failure the store icon just had.
    for (const browser of ['chrome', 'firefox']) {
      const action = (await manifestFor(browser)).action
      expect(action, `${browser}'s manifest must declare \`action\` for the on/off click to arrive`).toBeDefined()
      expect(action, `${browser}'s \`action\` grew a key — it is deliberately empty`).toEqual({})
    }
  })

  it('writes no `icons` key by hand either — the directory listing is the only declaration', async () => {
    // The other half of "one definition site". A hand-written `icons` map in the config would
    // override what WXT derives from src/public/icon/, and the directory test above would then be
    // checking files nobody reads.
    for (const browser of ['chrome', 'firefox']) {
      expect(
        Object.keys(await manifestFor(browser)),
        `${browser}'s manifest declares \`icons\` by hand; WXT derives it from src/public/icon/`,
      ).not.toContain('icons')
    }
  })
})

// ── the built artifact, which is the only thing that proves it ships ─────────
//
// Everything above holds in the source tree. What the browser actually loads is `.output/`, which
// is not committed, so these are the only conditional tests here — same idiom as
// `build-targets.acceptance.test.ts`, and for the same reason.
//
// THE CONDITION IS CURRENCY, NOT EXISTENCE. A build made before the icons changed reports the icons
// as they were — which in the unlucky case PASSES and tells us the old mark is fine. A stale pass is
// a lie, so an artifact older than any of the files that decide its contents counts as NO EVIDENCE,
// the suite skips, and the title says which command produces the evidence.

const outDir = join(packageRoot, '.output')

/** Everything that decides which icons end up in a build. */
const ICON_INPUTS = [...DECLARED_SIZES.map((size) => bundled(size)), join(packageRoot, 'wxt.config.ts')]

function noEvidence(dir: string, command: string): string | null {
  const manifest = join(dir, 'manifest.json')
  if (!existsSync(manifest)) return `nothing built yet — run \`${command}\``
  const builtAt = statSync(manifest).mtimeMs
  const stale = ICON_INPUTS.filter((input) => existsSync(input) && statSync(input).mtimeMs > builtAt)
  if (stale.length > 0) {
    return `the build predates ${stale.map((p) => basename(p)).join(', ')}, so it carries the icons as ` +
      `they were — run \`${command}\``
  }
  return null
}

const TARGETS = [
  { name: 'Chrome', dir: join(outDir, 'chrome-mv3'), command: 'pnpm --filter @say-again/extension build' },
  { name: 'Firefox', dir: join(outDir, 'firefox-mv3'), command: 'pnpm --filter @say-again/extension build:firefox' },
] as const

for (const target of TARGETS) {
  const gap = noEvidence(target.dir, target.command)
  // Vitest's reporters do not print skipped suites, so a silent skip is indistinguishable from a
  // run. Saying it on stderr is what makes the gap visible in `pnpm test`.
  if (gap !== null) console.warn(`store-icon.acceptance: SKIPPING the built ${target.name} artifact — ${gap}`)

  describe.skipIf(gap !== null)(
    `A1 — the built ${target.name} bundle${gap === null ? '' : ` [NO EVIDENCE: ${gap}]`}`,
    () => {
      const manifest = () => JSON.parse(readFileSync(join(target.dir, 'manifest.json'), 'utf8')) as Record<string, unknown>

      it('declares all four icon sizes, which is what fills the toolbar, the puzzle menu and the extensions card', () => {
        // Chrome picks the nearest declared size and rescales when one is missing. Losing the 16
        // does not blank the toolbar, it makes it fuzzy — which nobody reports as a bug and nobody
        // notices in review either.
        const icons = manifest().icons as Record<string, string> | undefined
        expect(icons, 'the built manifest has no `icons` key at all — Chrome would draw its own placeholder').toBeTruthy()
        expect(Object.keys(icons!).sort()).toEqual(['128', '16', '32', '48'])
      })

      it('actually contains the file each manifest entry points at', () => {
        // A manifest entry naming a file the build did not copy is a broken icon at load time, and
        // the manifest alone cannot show it.
        const icons = manifest().icons as Record<string, string>
        for (const [size, path] of Object.entries(icons)) {
          expect(existsSync(join(target.dir, path)), `the ${size}px icon points at ${path}, which is not in the bundle`).toBe(true)
        }
      })

      it('ships the store artwork itself at 128, byte for byte', () => {
        // The end-to-end statement of the whole item, made against the thing the browser loads
        // rather than against the source tree: what a user installs carries the same 128 the store
        // listing shows. Everything between here and `docs/store/icon-128.png` — the copy into
        // public/, WXT's asset pipeline — is covered by this one comparison.
        const icons = manifest().icons as Record<string, string>
        const shipped = readFileSync(join(target.dir, icons['128']!))
        expect(divergence(shipped, readFileSync(storeIcon))).toBeNull()
      })

      it('ships the other three sizes unchanged from src/public/icon/', () => {
        const icons = manifest().icons as Record<string, string>
        for (const size of [16, 32, 48] as const) {
          expect(
            divergence(readFileSync(join(target.dir, icons[String(size)]!)), readFileSync(bundled(size))),
            `the bundled ${size}px icon is not the file in src/public/icon/`,
          ).toBeNull()
        }
      })

      it('names no default_icon under `action` in the shipped manifest either', () => {
        // The source-tree version of this is asserted above against the config function. This is the
        // same guarantee against the file the browser parses, which is what WXT may add to.
        const action = manifest().action as Record<string, unknown> | undefined
        expect(action, 'the built manifest lost its `action` key; the on/off click would never arrive').toBeTruthy()
        expect(action, '`action.default_icon` is a second definition site for the four icon files').not.toHaveProperty(
          'default_icon',
        )
      })
    },
  )
}

// ── helpers ─────────────────────────────────────────────────────────────────

/**
 * `null` when two files are byte-identical, otherwise a sentence naming where they part company.
 *
 * Vitest's own `toEqual` on two 6.5 KB buffers prints a diff of thousands of numbers, which tells a
 * reader nothing about what to do; and comparing lengths alone would pass two different images that
 * happen to compress to the same size. So: length, then the first differing offset.
 */
function divergence(actual: Buffer, expected: Buffer): string | null {
  if (actual.equals(expected)) return null
  if (actual.length !== expected.length) {
    return `the two files are different sizes — ${actual.length} bytes against ${expected.length}`
  }
  const at = actual.findIndex((byte, i) => byte !== expected[i])
  return (
    `the two files are both ${actual.length} bytes but differ from byte ${at} onwards ` +
    `(0x${actual[at]!.toString(16).padStart(2, '0')} against 0x${expected[at]!.toString(16).padStart(2, '0')}) — ` +
    `the bundled icon and the store listing are showing different artwork`
  )
}

/** A path a person can place, relative to the repository root. */
function short(path: string): string {
  return path.startsWith(repoRoot) ? path.slice(repoRoot.length).replaceAll('\\', '/') : path
}
