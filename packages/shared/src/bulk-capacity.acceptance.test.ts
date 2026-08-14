// Acceptance tests for DW-147 / batch `throttle-bulk-billing` item 2, criterion B2 —
// the size contract between "what POST /cards/bulk accepts" and "what the client may
// put in one request".
//
// Written from the acceptance criteria and the public interface in the batch journal,
// NOT from the implementation (DEV_RULES §13.6). The journal's item-2 block pins the
// two names and the strict ordering; DD-41 explains why the unit is BYTES and why a
// card COUNT cannot bound a byte size (`CardSchema` limits no string's length).
//
// The other half of B2 — "no chunk the packer emits ever serialises above the budget"
// — cannot live here, because the packer lives in the extension. It is in
// `packages/extension/src/lib/sync/merge-service.chunking.acceptance.test.ts`, which
// asserts the property against pathological card shapes as well as realistic ones.
import { describe, it, expect } from 'vitest'
import {
  BULK_CHUNK_BUDGET_BYTES,
  MAX_BULK_BODY_BYTES,
  MAX_BULK_CARDS,
  FREE_CARD_LIMIT,
} from './cards.js'

describe('B2 — the bulk size contract lives in one file, in one unit', () => {
  it('both caps are exported from shared/cards.ts as byte counts', () => {
    // If either of these is `undefined`, the contract does not exist yet: the client
    // and the server are then each guessing at a number the other one holds.
    expect(typeof MAX_BULK_BODY_BYTES).toBe('number')
    expect(typeof BULK_CHUNK_BUDGET_BYTES).toBe('number')
    expect(Number.isInteger(MAX_BULK_BODY_BYTES)).toBe(true)
    expect(Number.isInteger(BULK_CHUNK_BUDGET_BYTES)).toBe(true)
    expect(MAX_BULK_BODY_BYTES).toBeGreaterThan(0)
    expect(BULK_CHUNK_BUDGET_BYTES).toBeGreaterThan(0)
  })

  it('the client can never build a request the endpoint refuses: budget < body cap', () => {
    // THE invariant. This is the whole of DW-147 in one line: the most the client is
    // allowed to put in one request must be strictly less than the most the endpoint
    // will accept. Today (before the fix) the relationship is the other way round —
    // the client may build ~68 KB and the endpoint accepts 16 KB — and the user's
    // cards are deleted as a result. This test fails if either side moves.
    expect(BULK_CHUNK_BUDGET_BYTES).toBeLessThan(MAX_BULK_BODY_BYTES)
  })

  it('the budget leaves real headroom, not one spare byte', () => {
    // A budget of `cap - 1` would satisfy the strict `<` above and still fail in
    // practice: the chunk is packed to the budget and then wrapped in the JSON array
    // envelope, HTTP framing and whatever a future field adds. DD-41 chose half the
    // cap deliberately. Half is the floor this asserts; anything at or below the cap
    // but without slack is the failure mode it exists to catch.
    expect(BULK_CHUNK_BUDGET_BYTES).toBeLessThanOrEqual(MAX_BULK_BODY_BYTES / 2)
  })

  it('the values DD-41 settled are the values in the file', () => {
    // Pinned so that changing either is a deliberate act with a failing test in front
    // of it, rather than a silent edit. If Lev raises them, this line is the one that
    // says "and someone thought about the other side".
    expect(MAX_BULK_BODY_BYTES).toBe(256 * 1024)
    expect(BULK_CHUNK_BUDGET_BYTES).toBe(128 * 1024)
  })

  it('the byte contract is INDEPENDENT of the card-count policy', () => {
    // DD-41's architectural point: after this change, raising the free tier cannot
    // re-open the defect at all. The byte caps must not be derived from, or expressed
    // as a multiple of, the card count — a derivation whose input is unbounded is not
    // a derivation. So: the count caps stay what they are, and neither byte cap is a
    // function of them.
    expect(MAX_BULK_CARDS).toBe(FREE_CARD_LIMIT)
    // A realistic card is ~679 bytes (DD-41, measured). If either byte cap were
    // derived from the count it would land near 100 * 679 = ~68 KB. Both are far
    // above that on purpose, and this asserts the caps are not a per-card budget.
    expect(MAX_BULK_BODY_BYTES / MAX_BULK_CARDS).toBeGreaterThan(1024)
    expect(BULK_CHUNK_BUDGET_BYTES / MAX_BULK_CARDS).toBeGreaterThan(1024)
  })

  it('a realistic maximum first sign-in still fits in ONE request', () => {
    // The acceptance behind the number choice (journal, questions section): a normal
    // first sign-in of up to 100 realistic cards must stay a single round trip,
    // exactly as it is today. 100 cards at the measured ~679 bytes is ~68 KB.
    const REALISTIC_CARD_BYTES = 679
    expect(MAX_BULK_CARDS * REALISTIC_CARD_BYTES).toBeLessThan(BULK_CHUNK_BUDGET_BYTES)
  })
})
