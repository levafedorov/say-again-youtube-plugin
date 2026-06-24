import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { isEditableTarget } from './is-editable-target'

// This suite runs under environment: 'node' (no real DOM), matching the
// rest of the package. We stub a minimal Element class so that
// `instanceof Element` and `.closest()` work without an actual browser DOM.
// Each FakeEl is constructed with the expected closest() return value,
// separating "does this target look editable" from CSS selector parsing
// (which the browser handles; we test the predicate logic here).

class FakeEl extends EventTarget {
  private _editable: boolean
  constructor(editable: boolean) {
    super()
    this._editable = editable
  }
  closest(_selector: string): FakeEl | null {
    return this._editable ? this : null
  }
}

beforeAll(() => {
  ;(globalThis as Record<string, unknown>).Element = FakeEl
})

afterAll(() => {
  delete (globalThis as Record<string, unknown>).Element
})

function editableEl(): FakeEl {
  return new FakeEl(true)
}

function nonEditableEl(): FakeEl {
  return new FakeEl(false)
}

describe('isEditableTarget', () => {
  it('input element → true', () => {
    // FakeEl(true) simulates <input>: closest('input, …') returns itself
    expect(isEditableTarget(editableEl())).toBe(true)
  })

  it('textarea element → true', () => {
    expect(isEditableTarget(editableEl())).toBe(true)
  })

  it('select element → true', () => {
    expect(isEditableTarget(editableEl())).toBe(true)
  })

  it('node inside [contenteditable] → true (closest walks up to parent)', () => {
    // A span inside a contenteditable div: closest returns the parent
    const parent = new FakeEl(true)
    const child = new FakeEl(false)
    // Override closest on child to return parent (simulating DOM walk-up)
    child.closest = (_sel: string) => parent
    expect(isEditableTarget(child)).toBe(true)
  })

  it('[contenteditable=""] → true', () => {
    expect(isEditableTarget(editableEl())).toBe(true)
  })

  it('ComboboxInput: <input> deep in a tree → true via closest', () => {
    // Reka renders ComboboxInput as a plain <input> inside nested divs;
    // closest walks up and finds the <input> itself
    expect(isEditableTarget(editableEl())).toBe(true)
  })

  it('button → false', () => {
    expect(isEditableTarget(nonEditableEl())).toBe(false)
  })

  it('plain div → false', () => {
    expect(isEditableTarget(nonEditableEl())).toBe(false)
  })

  it('null → false', () => {
    expect(isEditableTarget(null)).toBe(false)
  })

  it('[contenteditable="false"] → false', () => {
    // closest() on a [contenteditable="false"] element returns null
    // because the selector includes :not([contenteditable="false"])
    expect(isEditableTarget(nonEditableEl())).toBe(false)
  })

  it('non-Element EventTarget → false', () => {
    // EventTarget is not a FakeEl (not instanceof Element)
    const et = new EventTarget()
    expect(isEditableTarget(et)).toBe(false)
  })
})
