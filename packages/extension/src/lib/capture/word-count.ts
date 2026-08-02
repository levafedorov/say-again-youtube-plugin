/**
 * How many words a captured phrase has — the ONLY thing analytics is ever told about
 * what somebody selected or saved (AC A2.1, AC A2.2, AC-102).
 *
 * A count, never the text. It lives in one module because two events carry it from two
 * different layers — `phrase_selected` from the watch container and `phrase_saved` from
 * the phrases store — and two copies of "split on whitespace" is exactly how the same
 * phrase comes to be reported as five words by one event and six by the other.
 */
export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}
