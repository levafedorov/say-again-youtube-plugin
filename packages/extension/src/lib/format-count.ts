// Compact card-count formatting for the dashboard tab (AC-82, SRS §4.14) —
// exact logic from the reference mockup (minimal-design-dashboard.html):
//   < 1 000        → the exact number         (999)
//   1 000–9 999    → one decimal + k, .0 cut  (1.2k, 2k)
//   10 000–999 999 → rounded thousands        (15k)
//   ≥ 1 000 000    → one decimal + m, .0 cut  (1.2m, 2m)
// Compact is used ONLY on the tab; the panel footer and the control-bar badge
// keep the full number.
export function formatCountCompact(n: number): string {
  if (n < 1000) return String(n)
  if (n < 10_000) return (n / 1000).toFixed(1).replace('.0', '') + 'k'
  if (n < 1_000_000) return Math.round(n / 1000) + 'k'
  return (n / 1_000_000).toFixed(1).replace('.0', '') + 'm'
}
