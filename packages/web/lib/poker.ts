/** Pure helpers for planning poker. */

/** The card as a story point value, or null for "?" and coffee. */
export function cardPoints(card: string): number | null {
  return /^\d+(\.\d+)?$/.test(card) ? Number(card) : null
}

/** What to propose after the reveal: the most common number; a tie goes to the higher one. */
export function suggestedPoints(values: Array<string | null>): number | null {
  const count = new Map<number, number>()
  for (const v of values) {
    const p = v === null ? null : cardPoints(v)
    if (p !== null) count.set(p, (count.get(p) ?? 0) + 1)
  }
  return [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null
}

/** The next issue without an estimate after `current`, wrapping around; null when everything is estimated. */
export function nextUnestimated(issues: Array<{ key: string; storyPoints: number | null }>, current: string | null): string | null {
  const at = issues.findIndex((i) => i.key === current)
  const ordered = [...issues.slice(at + 1), ...issues.slice(0, Math.max(at, 0))]
  return ordered.find((i) => i.storyPoints === null && i.key !== current)?.key ?? null
}
