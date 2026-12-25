/* eslint-disable no-bitwise */
/**
 * The O(frames) rescorer must produce exactly the same log-likelihoods as the
 * brute-force full CTC forward it replaces. This fuzzes random heads and
 * sequences (including too-short takes, adjacent duplicates, edits at both
 * ends, deletion to the empty sequence and insertion at the end) against
 * ctcLogLikelihood for every substitution, deletion and insertion.
 */
import { ctcLogLikelihood, type HeadMatrix } from '../src/features/scoring/ctc';
import {
  buildRescorer,
  deletionLL,
  insertionLL,
  substitutionLL,
} from '../src/features/scoring/rescore';

const BLANK = 0;

// Deterministic PRNG (mulberry32) so any failure reproduces exactly.
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomHead(rng: () => number, frames: number, classes: number): HeadMatrix {
  const values = new Float32Array(frames * classes);
  for (let i = 0; i < values.length; i++) {
    values[i] = Math.log(rng() * 0.9 + 0.05);
  }
  return { frames, classes, values };
}

function expectClose(actual: number, expected: number, what: string) {
  if (actual === -Infinity && expected === -Infinity) return;
  // One finite and one -inf, or NaN from -inf - (-inf): fail loudly.
  const diff = Math.abs(actual - expected);
  if (!Number.isFinite(diff) || diff > 1e-6) {
    throw new Error(`${what}: rescorer ${actual} vs brute force ${expected}`);
  }
}

function checkAllEdits(head: HeadMatrix, seq: number[], label: string) {
  const r = buildRescorer(head, seq, BLANK);
  expectClose(r.ll, ctcLogLikelihood(head, seq, BLANK), `${label} reference LL`);
  for (let p = 0; p < seq.length; p++) {
    for (let to = 1; to < head.classes; to++) {
      if (to === seq[p]) continue;
      const alt = seq.slice();
      alt[p] = to;
      expectClose(
        substitutionLL(r, p, to),
        ctcLogLikelihood(head, alt, BLANK),
        `${label} sub@${p}->${to}`,
      );
    }
    const del = seq.slice(0, p).concat(seq.slice(p + 1));
    expectClose(
      deletionLL(r, p),
      ctcLogLikelihood(head, del, BLANK),
      `${label} del@${p}`,
    );
    for (let v = 1; v < head.classes; v++) {
      const ins = seq.slice(0, p).concat([v]).concat(seq.slice(p));
      expectClose(
        insertionLL(r, p, v),
        ctcLogLikelihood(head, ins, BLANK),
        `${label} ins@${p}:${v}`,
      );
    }
  }
  // Insertion at the very end (index seq.length).
  for (let v = 1; v < head.classes; v++) {
    const ins = seq.concat([v]);
    expectClose(
      insertionLL(r, seq.length, v),
      ctcLogLikelihood(head, ins, BLANK),
      `${label} ins@end:${v}`,
    );
  }
}

describe('rescore matches brute-force CTC exactly', () => {
  it('fuzzes random heads, sequences and every single-unit edit', () => {
    const rng = makeRng(20261225);
    for (let iter = 0; iter < 80; iter++) {
      const classes = 3 + Math.floor(rng() * 4); // 3..6
      const frames = 1 + Math.floor(rng() * 12); // 1..12, often too short to fit
      const len = 1 + Math.floor(rng() * 5); // 1..5, many impossible alignments
      const seq: number[] = [];
      for (let i = 0; i < len; i++) {
        seq.push(1 + Math.floor(rng() * (classes - 1)));
      }
      const head = randomHead(rng, frames, classes);
      checkAllEdits(head, seq, `iter${iter} T${frames} C${classes} [${seq}]`);
    }
  });

  it('covers adjacent duplicate units (jump rule) and longer takes', () => {
    const rng = makeRng(7);
    const head = randomHead(rng, 40, 8);
    checkAllEdits(head, [2, 2, 3, 3, 2], 'duplicates T40');
    checkAllEdits(head, [5, 5], 'pair T40');
    const short = randomHead(rng, 6, 8);
    checkAllEdits(short, [7, 7, 7], 'triples T6');
  });

  it('matches on a long confident head (the float64 underflow regime)', () => {
    // Real heads are confident: the expected symbol and blank get most of the
    // probability and everything else is tiny. There the best entry and best
    // exit sit hundreds of nats apart, which is what broke independent
    // max-scaling (valid pairs underflowed to zero and LL read as -Infinity).
    const T = 120;
    const classes = 38;
    const seq = [3, 32, 13, 25, 32, 24, 34, 27, 32, 11];
    const values = new Float32Array(T * classes);
    for (let t = 0; t < T; t++) {
      for (let c = 0; c < classes; c++) values[t * classes + c] = Math.log(0.001);
      values[t * classes + 0] = Math.log(0.4); // blank column decays slowly
      values[t * classes + seq[t % seq.length]] = Math.log(0.59);
    }
    checkAllEdits({ frames: T, classes, values }, seq, 'confident T120');
  });

  it('matches on a single frame and a single unit', () => {
    const rng = makeRng(99);
    checkAllEdits(randomHead(rng, 1, 4), [2], 'T1');
    checkAllEdits(randomHead(rng, 1, 4), [2, 3], 'T1 two units');
  });
});
