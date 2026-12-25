/* eslint-disable no-bitwise */
/**
 * Exact fast rescoring of single-edit CTC alternatives (documented engine step 5).
 *
 * The engine needs the log-likelihood of every single-unit edit of the expected
 * path: substitutions, one deletion and vowel insertions per site, plus the same
 * for every word window. A full CTC forward per edit is O(frames x states) and a
 * long take needs thousands of edits, which is minutes to hours on a phone.
 *
 * Instead the forward (alpha) and backward (beta) tables of the reference path
 * are computed once per head, and each edit is evaluated exactly in O(frames):
 * CTC alignments are monotone, so the modified state is occupied for one
 * contiguous run of frames, and the sum over (entry, exit) pairs factorises.
 * Deletions and insertions also account for alignments that jump over the
 * affected blank. The results are identical to ctcLogLikelihood, which
 * __tests__/rescore.test.ts proves against it on random heads and sequences.
 */
import { logAdd, type HeadMatrix } from './ctc';

const NEG_INF = -Infinity;

export type Rescorer = {
  values: Float32Array;
  classes: number;
  frames: number;
  /** State chain symbols: blank, unit 0, blank, unit 1, ... */
  states: Int32Array;
  /** Forward table, frame-major: alpha[t * U + u]. */
  alpha: Float64Array;
  /** Backward table, frame-major: beta[t * U + u]. */
  beta: Float64Array;
  /** Log-likelihood of the reference path itself (equals ctcLogLikelihood). */
  ll: number;
  /** Reusable buffers; a rescorer is used by one candidate at a time. */
  scratch: {
    pin: Float64Array;
    pout: Float64Array;
    ep: Float64Array;
    aux: Float64Array;
  };
};

function chainStates(sequence: readonly number[], blank: number): Int32Array {
  const U = 2 * sequence.length + 1;
  const states = new Int32Array(U);
  for (let u = 0; u < U; u++) {
    states[u] = u % 2 === 0 ? blank : sequence[(u - 1) >> 1];
  }
  return states;
}

/** Forward and backward tables of the reference path, same maths as ctc.ts. */
export function buildRescorer(
  head: HeadMatrix,
  sequence: readonly number[],
  blank: number,
): Rescorer {
  const T = head.frames;
  const C = head.classes;
  const values = head.values;
  const states = chainStates(sequence, blank);
  const U = states.length;
  const alpha = new Float64Array(T * U).fill(NEG_INF);
  const beta = new Float64Array(T * U).fill(NEG_INF);

  // Forward: alpha[t, u] = P(alignment of states 0..u over frames 0..t, ending
  // at u at t). Init and termination mirror ctcLogLikelihood exactly.
  alpha[0] = values[blank];
  if (U > 1) alpha[1] = values[sequence[0]];
  for (let t = 1; t < T; t++) {
    const off = t * U;
    const prevOff = off - U;
    const emitOff = t * C;
    for (let u = 0; u < U; u++) {
      let score = alpha[prevOff + u];
      if (u > 0) score = logAdd(score, alpha[prevOff + u - 1]);
      if (u > 1 && states[u] !== blank && states[u] !== states[u - 2]) {
        score = logAdd(score, alpha[prevOff + u - 2]);
      }
      if (score !== NEG_INF) alpha[off + u] = score + values[emitOff + states[u]];
    }
  }
  const ll = logAdd(
    alpha[(T - 1) * U + U - 1],
    U > 1 ? alpha[(T - 1) * U + U - 2] : NEG_INF,
  );

  // Backward: beta[t, u] = P(alignment of states u..U-1 over frames t..T-1,
  // starting at u at t, including u's emission at t).
  const last = (T - 1) * U;
  const lastEmit = (T - 1) * C;
  beta[last + U - 1] = values[lastEmit + states[U - 1]];
  if (U > 1) beta[last + U - 2] = values[lastEmit + states[U - 2]];
  for (let t = T - 2; t >= 0; t--) {
    const off = t * U;
    const nextOff = off + U;
    const emitOff = t * C;
    for (let u = 0; u < U; u++) {
      let score = beta[nextOff + u];
      if (u + 1 < U) score = logAdd(score, beta[nextOff + u + 1]);
      if (u + 2 < U && states[u + 2] !== blank && states[u + 2] !== states[u]) {
        score = logAdd(score, beta[nextOff + u + 2]);
      }
      if (score !== NEG_INF) beta[off + u] = values[emitOff + states[u]] + score;
    }
  }

  return {
    values,
    classes: C,
    frames: T,
    states,
    alpha,
    beta,
    ll,
    scratch: {
      pin: new Float64Array(T),
      pout: new Float64Array(T),
      ep: new Float64Array(T),
      aux: new Float64Array(T),
    },
  };
}

/**
 * logsum over pairs tIn <= tOut of pin[tIn] + emit(tIn..tOut) + pout[tOut],
 * where ep[k] = sum of log emit(t) for t <= k. O(frames) via prefix
 * factorisation.
 *
 * Scaling: the two sides are scaled JOINTLY by the best valid pair
 * (bestPair = max over t of pout[t] + ep[t] + runningMax(X up to t)), not by
 * independent maxima. On a confident head the best entry and the best exit can
 * sit hundreds of nats apart, and independent scaling underflows every valid
 * pair to zero in float64; with the joint scale the dominant pair is exactly 1
 * and nothing that matters can underflow.
 */
function runSum(r: Rescorer, pin: Float64Array, pout: Float64Array, ep: Float64Array): number {
  const T = r.frames;
  const xOf = (t: number) => pin[t] - (t > 0 ? ep[t - 1] : 0);
  // First pass: the best valid pair, with a running max over entries.
  let bestPair = NEG_INF;
  let runMax = NEG_INF;
  for (let t = 0; t < T; t++) {
    if (pin[t] !== NEG_INF && xOf(t) > runMax) runMax = xOf(t);
    if (pout[t] !== NEG_INF && runMax !== NEG_INF) {
      const pair = pout[t] + ep[t] + runMax;
      if (pair > bestPair) bestPair = pair;
    }
  }
  if (bestPair === NEG_INF) return NEG_INF;
  // Second pass: prefix-sum the entries (rescaled whenever the running max
  // moves) and fold in the exits relative to bestPair.
  let acc = 0;
  let sum = 0;
  runMax = NEG_INF;
  for (let t = 0; t < T; t++) {
    if (pin[t] !== NEG_INF) {
      const x = xOf(t);
      if (x > runMax) {
        acc = runMax === NEG_INF ? 1 : acc * Math.exp(runMax - x) + 1;
        runMax = x;
      } else {
        acc += Math.exp(x - runMax);
      }
    }
    if (pout[t] !== NEG_INF && runMax !== NEG_INF) {
      sum += Math.exp(pout[t] + ep[t] + runMax - bestPair) * acc;
    }
  }
  return bestPair + Math.log(sum);
}

/** Numerically stable logsum over a buffer. */
function logSumScaled(v: Float64Array, T: number): number {
  let m = NEG_INF;
  for (let t = 0; t < T; t++) {
    if (v[t] > m) m = v[t];
  }
  if (m === NEG_INF) return NEG_INF;
  let s = 0;
  for (let t = 0; t < T; t++) {
    if (v[t] !== NEG_INF) s += Math.exp(v[t] - m);
  }
  return m + Math.log(s);
}

/**
 * LL of the sequence with sequence[p] := `to`, exactly. The chain is unchanged,
 * only the emission column of state 2p+1 differs, and every alignment occupies
 * that state for one contiguous run of frames.
 */
export function substitutionLL(r: Rescorer, p: number, to: number): number {
  const { values, classes: C, frames: T, states, alpha, beta } = r;
  const U = states.length;
  const m = 2 * p + 1;
  if (m < 1 || m >= U) return NEG_INF;
  // Jump into the modified state from two states back (over the blank), if the
  // candidate's symbol there allows it.
  const jumpIn = m >= 2 && to !== states[m - 2];
  const jumpOut = m + 2 < U && states[m + 2] !== to;
  const { pin, pout, ep } = r.scratch;
  pin.fill(NEG_INF);
  pout.fill(NEG_INF);
  let e = 0;
  for (let t = 0; t < T; t++) {
    e += values[t * C + to];
    ep[t] = e;
    if (t === 0) {
      // An alignment may start at state 1 (the frame-0 init in ctc.ts).
      if (m === 1) pin[0] = 0;
    } else {
      let s = alpha[(t - 1) * U + m - 1];
      if (jumpIn) s = logAdd(s, alpha[(t - 1) * U + m - 2]);
      pin[t] = s;
    }
    if (t === T - 1) {
      // An alignment may end on the last or second-to-last state.
      pout[t] = m === U - 1 || m === U - 2 ? 0 : NEG_INF;
    } else {
      let s = m + 1 < U ? beta[(t + 1) * U + m + 1] : NEG_INF;
      if (jumpOut) s = logAdd(s, beta[(t + 1) * U + m + 2]);
      pout[t] = s;
    }
  }
  return runSum(r, pin, pout, ep);
}

/**
 * LL of the sequence without sequence[p], exactly. The chain loses the unit's
 * state and its trailing blank; the blank before it becomes a merged blank that
 * alignments either run through or jump over.
 */
export function deletionLL(r: Rescorer, p: number): number {
  const { values, classes: C, frames: T, states, alpha, beta } = r;
  const U = states.length;
  const n = (U - 1) >> 1;
  if (p < 0 || p >= n) return NEG_INF;
  const blankSym = states[0];
  const b = 2 * p; // merged blank (candidate index == reference index)
  const next = 2 * p + 3; // reference state of the unit after the deleted one
  const Up = U - 2; // candidate chain length
  const { pin, pout, ep, aux } = r.scratch;
  pin.fill(NEG_INF);
  pout.fill(NEG_INF);
  let e = 0;
  for (let t = 0; t < T; t++) {
    e += values[t * C + blankSym];
    ep[t] = e;
    if (t === 0) {
      if (p === 0) pin[0] = 0; // start at state 0 (the merged blank)
    } else if (p >= 1) {
      // Entry into the merged blank is a move from the previous unit; a jump
      // into a blank is never allowed by the chain rule.
      pin[t] = alpha[(t - 1) * U + (b - 1)];
    }
    if (t === T - 1) {
      pout[t] = b === Up - 1 || b === Up - 2 ? 0 : NEG_INF;
    } else {
      pout[t] = next < U ? beta[(t + 1) * U + next] : NEG_INF;
    }
  }
  const run = runSum(r, pin, pout, ep);
  // Alignments that jump over the merged blank from the unit before it
  // straight to the unit after it (allowed when those two units differ). For
  // p === 0 this is the alignment that starts at candidate state 1 directly,
  // which the frame-0 init always allows.
  let jump = NEG_INF;
  if (next < U && (p === 0 || states[next] !== states[b - 1])) {
    aux.fill(NEG_INF);
    for (let t = 0; t < T; t++) {
      if (t === 0) {
        if (p === 0) aux[0] = beta[next]; // start at candidate state 1
      } else if (p >= 1) {
        aux[t] = alpha[(t - 1) * U + (b - 1)] + beta[t * U + next];
      }
    }
    jump = logSumScaled(aux, T);
  }
  let result = logAdd(run, jump);
  // Deleting the last unit: the merged blank is the candidate's last state, so
  // alignments may also end on the previous unit (the candidate's
  // second-to-last state) at the final frame without ever entering the blank.
  if (p === n - 1 && b - 1 >= 0) {
    result = logAdd(result, alpha[(T - 1) * U + (b - 1)]);
  }
  return result;
}

/**
 * LL of the sequence with `v` inserted at index p (before old sequence[p]),
 * exactly. The chain gains the inserted unit's state plus its trailing blank;
 * every alignment must emit the inserted unit for one contiguous run.
 */
export function insertionLL(r: Rescorer, p: number, v: number): number {
  const { values, classes: C, frames: T, states, alpha, beta } = r;
  const U = states.length;
  const n = (U - 1) >> 1;
  if (p < 0 || p > n) return NEG_INF;
  const blankSym = states[0];
  const m = 2 * p + 1; // candidate state index of the inserted unit
  const Up = U + 2; // candidate chain length
  const after = 2 * p + 1; // reference state of old sequence[p] (candidate m + 2)
  const jumpIn = p >= 1 && v !== states[m - 2]; // over the blank before v
  const jumpOut = after < U && states[after] !== v; // over the blank after v
  const { pin, pout, ep, aux } = r.scratch;
  // Backward table of the blank that follows v (candidate state m + 1): stay,
  // or move to candidate m + 2 (old sequence[p]). No jump out of a blank.
  const bNext = aux;
  bNext.fill(NEG_INF);
  for (let t = T - 1; t >= 0; t--) {
    let sc;
    if (t === T - 1) {
      sc = m + 1 === Up - 1 || m + 1 === Up - 2 ? 0 : NEG_INF;
    } else {
      sc = bNext[t + 1];
      if (after < U) sc = logAdd(sc, beta[(t + 1) * U + after]);
    }
    bNext[t] = sc === NEG_INF ? NEG_INF : sc + values[t * C + blankSym];
  }
  pin.fill(NEG_INF);
  pout.fill(NEG_INF);
  let e = 0;
  for (let t = 0; t < T; t++) {
    e += values[t * C + v];
    ep[t] = e;
    if (t === 0) {
      if (p === 0) pin[0] = 0; // start at candidate state 1 (the inserted unit)
    } else {
      // Move from the blank before v (same state in both chains), or jump over
      // that blank from the previous unit.
      let s = alpha[(t - 1) * U + (m - 1)];
      if (jumpIn) s = logAdd(s, alpha[(t - 1) * U + (m - 2)]);
      pin[t] = s;
    }
    if (t === T - 1) {
      pout[t] = m === Up - 1 || m === Up - 2 ? 0 : NEG_INF;
    } else {
      let s = bNext[t + 1];
      if (jumpOut) s = logAdd(s, beta[(t + 1) * U + after]);
      pout[t] = s;
    }
  }
  return runSum(r, pin, pout, ep);
}





