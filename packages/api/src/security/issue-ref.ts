/**
 * The one rule for reading an issue reference from a URL segment.
 *
 * Issue ids are PostgreSQL `integer` values, so 2147483647 is the exclusive upper bound; everything else is an issue
 * key. Zero-padded ids ("0000000123") are ids as well, which is what the handlers resolve with `Number(...)`.
 *
 * The request guard and `issueRefOf()` must both use this function. When they parsed identifiers differently the guard
 * could skip a security-level check for a reference the handler still resolved (see WOR-3100).
 */
export const ISSUE_ID_LIMIT = 2147483647;

/** The issue id `ref` names, or null when `ref` is a key (or an id outside the column's range). */
export function issueIdOf(ref: string): number | null {
  if (!/^\d+$/.test(ref)) return null;
  const n = Number(ref);
  return Number.isSafeInteger(n) && n < ISSUE_ID_LIMIT ? n : null;
}

/** Issue keys are stored upper-case (generateIssueKey uppercases the project key); resolve any casing to that form. */
export function normalizeIssueKey(ref: string): string {
  return ref.toUpperCase();
}
