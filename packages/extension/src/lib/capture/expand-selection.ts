// Expand a selection Range so its ends snap to WHOLE words — a drag that grabbed only
// part of a word ("thats as|s") captures the full word ("thats ass"). We walk the start
// offset LEFT and the end offset RIGHT over word characters within the boundary text
// nodes. A selection spanning several word spans (the karaoke strip) expands each end
// within its own text node, which is exactly the two half-words at the drag ends.
//
// Word characters = Unicode letters/digits plus the intra-word apostrophe (' / ’) and
// hyphen, so contractions ("that's") and hyphenated words ("well-known") stay whole.
// Non-word characters (spaces, most punctuation) are boundaries, so leading/trailing
// spaces or commas are never pulled in.
const WORD_CHAR = /[\p{L}\p{N}'’-]/u
const TEXT_NODE = 3 // Node.TEXT_NODE — as a literal so it works without the DOM `Node` global (unit tests run under environment: 'node')

export function expandRangeToWords(range: Range): void {
  const { startContainer, startOffset, endContainer, endOffset } = range
  if (startContainer?.nodeType === TEXT_NODE) {
    const t = startContainer.textContent ?? ''
    let s = startOffset
    while (s > 0 && WORD_CHAR.test(t[s - 1])) s--
    if (s !== startOffset) range.setStart(startContainer, s)
  }
  if (endContainer?.nodeType === TEXT_NODE) {
    const t = endContainer.textContent ?? ''
    let e = endOffset
    while (e < t.length && WORD_CHAR.test(t[e])) e++
    if (e !== endOffset) range.setEnd(endContainer, e)
  }
}
