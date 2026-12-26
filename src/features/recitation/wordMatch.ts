/**
 * Position-only unit similarity for the live highlight tracker
 * (docs/word-tracker-plan.md, section 3.2). Pure functions over unit ids: no
 * React, no SDK imports, no judgement of the recitation anywhere.
 */

/** One expected word of the ayah: its index and its unit ids. */
export type ExpectedWord = { index: number; ids: number[] };

/** Normalized similarity of two unit-id sequences: 1 = identical, 0 = unrelated. */
export function matchScore(heard: readonly number[], expected: readonly number[]): number {
  const a = heard.length;
  const b = expected.length;
  if (a === 0 || b === 0) return 0;
  // Levenshtein distance over a rolling row.
  let prev = new Array<number>(b + 1);
  let cur = new Array<number>(b + 1);
  for (let j = 0; j <= b; j++) prev[j] = j;
  for (let i = 1; i <= a; i++) {
    cur[0] = i;
    for (let j = 1; j <= b; j++) {
      const cost = heard[i - 1] === expected[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return 1 - prev[b] / Math.max(a, b);
}

/**
 * A heard unit window counts as a match above this similarity. A
 * position-following heuristic (one wrong unit in a four-unit word still
 * matches); it is never applied to any judgement.
 */
export const MATCH_TOLERANCE = 0.7;
