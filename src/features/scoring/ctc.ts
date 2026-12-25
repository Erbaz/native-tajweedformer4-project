/* eslint-disable no-bitwise */
/** Pure CTC forward log-likelihood and Viterbi path over the 38-token vocabulary. */

export type HeadMatrix = {
  frames: number;
  classes: number;
  values: Float32Array;
};

const NEG_INF = -Infinity;

export function logAdd(a: number, b: number): number {
  if (a === NEG_INF) return b;
  if (b === NEG_INF) return a;
  if (a < b) {
    const t = a;
    a = b;
    b = t;
  }
  return a + Math.log1p(Math.exp(b - a));
}

/** Full-sequence CTC forward log-likelihood LL(H, S) in log space. */
export function ctcLogLikelihood(
  head: HeadMatrix,
  sequence: readonly number[],
  blank: number,
): number {
  const { frames, classes, values } = head;
  const U = 2 * sequence.length + 1;
  const states = new Array<number>(U);
  for (let u = 0; u < U; u++) {
    states[u] = u % 2 === 0 ? blank : sequence[(u - 1) >> 1];
  }
  let prev = new Float64Array(U).fill(NEG_INF);
  let cur = new Float64Array(U);
  prev[0] = values[blank];
  if (U > 1) prev[1] = values[sequence[0]];

  for (let t = 1; t < frames; t++) {
    const off = t * classes;
    cur.fill(NEG_INF);
    for (let u = 0; u < U; u++) {
      let score = prev[u];
      if (u > 0) score = logAdd(score, prev[u - 1]);
      if (
        u > 1 &&
        states[u] !== blank &&
        states[u] !== states[u - 2]
      ) {
        score = logAdd(score, prev[u - 2]);
      }
      if (score !== NEG_INF) cur[u] = score + values[off + states[u]];
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return logAdd(prev[U - 1], U > 1 ? prev[U - 2] : NEG_INF);
}

export type Span = [unitIndex: number, firstFrame: number, frameAfterLast: number];

/**
 * Viterbi alignment on a 20 ms CTC head. State chain: blank, word 1 units, blank,
 * word 2 units, ..., blank. Tie order: stay before move before jump; on the last
 * frame the last blank wins over the last unit.
 */
export function viterbiSpans(
  head: HeadMatrix,
  units: readonly number[],
  wordOfUnit: readonly number[],
  blank: number,
): Span[] {
  const { frames, classes, values } = head;
  const stateUnit: number[] = [-1];
  const stateToken: number[] = [blank];
  let word = 0;
  for (let i = 0; i < units.length; i++) {
    if (i > 0 && wordOfUnit[i] !== word) {
      stateUnit.push(-1);
      stateToken.push(blank);
      word = wordOfUnit[i];
    }
    stateUnit.push(i);
    stateToken.push(units[i]);
  }
  stateUnit.push(-1);
  stateToken.push(blank);

  const M = stateUnit.length;
  const score = new Float64Array(M).fill(NEG_INF);
  const back = new Int32Array(frames * M).fill(-1);
  score[0] = values[stateToken[0]];
  if (M > 1) score[1] = values[stateToken[1]];

  for (let t = 1; t < frames; t++) {
    const off = t * classes;
    const next = new Float64Array(M).fill(NEG_INF);
    const backOff = t * M;
    for (let u = 0; u < M; u++) {
      let best = NEG_INF;
      let from = -1;
      // stay
      if (score[u] > best) {
        best = score[u];
        from = u;
      }
      // move
      if (u > 0 && score[u - 1] > best) {
        best = score[u - 1];
        from = u - 1;
      }
      // jump over a blank to the unit after it
      if (u > 1 && stateUnit[u - 1] === -1 && score[u - 2] > best) {
        best = score[u - 2];
        from = u - 2;
      }
      if (best !== NEG_INF) {
        next[u] = best + values[off + stateToken[u]];
        back[backOff + u] = from;
      }
    }
    score.set(next);
  }

  let end = M - 1;
  if (M > 1 && score[M - 2] > score[M - 1]) end = M - 2;

  const first = new Array<number>(units.length).fill(-1);
  const last = new Array<number>(units.length).fill(-1);
  let u = end;
  for (let t = frames - 1; t >= 0; t--) {
    const unit = stateUnit[u];
    if (unit >= 0) {
      first[unit] = first[unit] < 0 ? t : Math.min(first[unit], t);
      last[unit] = Math.max(last[unit], t);
    }
    u = back[t * M + u];
    if (u < 0) break;
  }
  const spans: Span[] = [];
  for (let i = 0; i < units.length; i++) {
    if (first[i] >= 0) spans.push([i, first[i], last[i] + 1]);
  }
  return spans;
}
