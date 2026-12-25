/**
 * Documented calibrated feedback engine (ref/engine.md).
 * Pure TypeScript: no React, no SDK imports, no thresholds in code.
 * Thresholds, cuts and weights are read only from the loaded model's calibration.
 */
import { viterbiSpans, type HeadMatrix, type Span } from './ctc';
import {
  buildRescorer,
  deletionLL,
  insertionLL,
  substitutionLL,
  type Rescorer,
} from './rescore';

export const BLANK = 0;
export const WORD_BAR = 1;
const CONSONANTS = Array.from({ length: 29 }, (_, i) => i + 2); // 2..30 (28 consonants + ikhfa nasal)
const VOWELS = [31, 32, 33, 34, 35, 36];
const QALQALAH_IDS = [3, 6, 9, 17, 22];

const isVowel = (id: number) => id >= 31 && id <= 36;
const isConsonantOrNasal = (id: number) => id >= 2 && id <= 30;
const isSiteConsonant = (id: number) => id >= 2 && id <= 29;

export type Calibration = {
  classes: string[];
  contexts: Record<string, any>;
};

export type EngineInput = {
  heads: Record<string, HeadMatrix>;
  calibration: Calibration;
  context: string;
  /** Expected unit ids with word bars, as model.reference.units gives them. */
  units: number[];
  /** Word index per unit in `units`, as derived from model.reference.words. */
  words: number[];
  lengthening: Array<{ unit: number; class: string; scoring: number[] }>;
  geminate: number[];
  preset?: string;
  optIn?: string[];
  wordPreset?: string;
};

type Candidate = {
  window: number[];
  cls: string;
  label: string;
  /** Which single-unit edit this is, at `pos` inside the window. */
  kind: 'sub' | 'del' | 'ins';
  pos: number;
  /** New symbol for a substitution, inserted vowel for an insertion. */
  to?: number;
};

function classifySubstitution(from: number, to: number): string {
  if (isVowel(from) && isVowel(to)) {
    const pair = `${from}-${to}`;
    if (pair === '31-34' || pair === '32-35' || pair === '33-36') return 'short_to_long';
    if (pair === '34-31' || pair === '35-32' || pair === '36-33') return 'long_to_short';
    return 'vowel_sub';
  }
  return 'cons_sub';
}

/** Step 5: every single-unit edit inside a window, in the documented order. */
function candidates(window: readonly number[], allowEmpty: boolean): Candidate[] {
  const out: Candidate[] = [];
  for (let pos = 0; pos < window.length; pos++) {
    const id = window[pos];
    const group = isVowel(id) ? VOWELS : CONSONANTS;
    for (const to of group) {
      if (to === id) continue;
      const next = window.slice();
      next[pos] = to;
      out.push({ window: next, cls: classifySubstitution(id, to), label: `sub${pos}`, kind: 'sub', pos, to });
    }
    if (allowEmpty || window.length > 1) {
      out.push({
        window: [...window.slice(0, pos), ...window.slice(pos + 1)],
        cls: isVowel(id) ? 'vowel_del' : 'cons_del',
        label: `del${pos}`,
        kind: 'del',
        pos,
      });
    }
    const hasVowelAfter = window.slice(pos + 1).some(isVowel);
    if (isConsonantOrNasal(id) && !hasVowelAfter) {
      for (const vowel of VOWELS) {
        out.push({
          window: [...window.slice(0, pos + 1), vowel, ...window.slice(pos + 1)],
          cls: 'vowel_ins',
          label: `ins${pos}`,
          kind: 'ins',
          pos,
          to: vowel,
        });
      }
    }
  }
  return out;
}

/**
 * Exact LL of one single-unit edit of the path via the head's rescorer:
 * the same number ctcLogLikelihood would return for the edited sequence, in
 * O(frames) instead of a full CTC forward.
 */
function candidateLL(res: Rescorer, cand: Candidate, base: number): number {
  const at = base + cand.pos;
  if (cand.kind === 'sub') return substitutionLL(res, at, cand.to!);
  if (cand.kind === 'del') return deletionLL(res, at);
  return insertionLL(res, at + 1, cand.to!);
}

/** Step 2: fold the word bar into blank on inter1_log_probs. */
function prepareInter1(head: HeadMatrix): HeadMatrix {
  const values = new Float32Array(head.values.length);
  for (let t = 0; t < head.frames; t++) {
    const off = t * head.classes;
    for (let c = 0; c < head.classes; c++) values[off + c] = head.values[off + c];
    values[off + BLANK] = Math.log(
      Math.exp(values[off + BLANK]) + Math.exp(values[off + WORD_BAR]),
    );
    values[off + WORD_BAR] = -Infinity;
  }
  return { frames: head.frames, classes: head.classes, values };
}

function statusAllows(status: string | undefined, preset: string, optIn: readonly string[], cls: string): boolean {
  if (!status || status === 'off') return false;
  if (status === 'validated') return true;
  return optIn.includes(cls) || optIn.includes('all');
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Steps 1–14 of ref/engine.md, returning detailed values for the vectors gate.
 * A generator: each `yield` falls between candidate CTC passes (the expensive
 * part), so `scoreTakeAsync` can keep the JS thread responsive while scoring.
 */
/** Live progress of the async drain: which pass is running and how many remain. */
export type ScoringProgress = { phase: 'sites' | 'words'; done: number; total: number };

export function* scoreTakeSteps(input: EngineInput): Generator<ScoringProgress, any, void> {
  const { calibration, context, optIn = [] } = input;
  const ctx = calibration.contexts[context];
  if (!ctx) throw new Error(`No calibration for context ${context}`);
  const fusion = ctx.fusion;
  const clip = fusion.clip as [number, number];
  const preset = input.preset ?? 'strict';

  // Step 1: path without word bars, word of each unit.
  const path: number[] = [];
  const pathWord: number[] = [];
  for (let i = 0; i < input.units.length; i++) {
    if (input.units[i] === WORD_BAR) continue;
    path.push(input.units[i]);
    pathWord.push(input.words[i] ?? 0);
  }
  const wordCount = pathWord.length > 0 ? pathWord[pathWord.length - 1] + 1 : 0;

  // Step 2: heads. The forward/backward tables of the expected path are built
  // once per head; every candidate edit is then scored exactly in O(frames)
  // instead of one full O(frames x states) CTC forward per candidate.
  const A = input.heads.log_probs;
  const B = prepareInter1(input.heads.inter1_log_probs);
  const rescorerA = buildRescorer(A, path, BLANK);
  const rescorerB = buildRescorer(B, path, BLANK);
  const llAP = rescorerA.ll;
  const llBP = rescorerB.ll;

  // Step 3–9: sites, alternatives, fused LLR, best per class, flags.
  const evaluatedSites: any[] = [];
  const mustFlag: Record<string, Array<[number, string]>> = {
    strict: [], balanced: [], sensitive: [], very_sensitive: [],
  };

  for (let i = 0; i < path.length; i++) {
    if (!isSiteConsonant(path[i])) continue;
    const windowLen = i + 1 < path.length && isVowel(path[i + 1]) ? 2 : 1;
    const window = path.slice(i, i + windowLen);
    const best: Record<string, { fused: number; llrA: number; llrB: number; alternative: number[]; label: string }> = {};
    const seenOrder: string[] = [];

    for (const cand of candidates(window, true)) {
      yield { phase: 'sites', done: i + 1, total: path.length };
      const llrA = candidateLL(rescorerA, cand, i) - llAP;
      const llrB = candidateLL(rescorerB, cand, i) - llBP;
      const a = fusion.a[cand.cls] ?? fusion.a.default;
      let fused = a * llrA + (1 - a) * llrB;
      if (!Number.isFinite(fused)) fused = -30;
      fused = Math.max(clip[0], Math.min(clip[1], fused));
      if (!(cand.cls in best)) seenOrder.push(cand.cls);
      const prev = best[cand.cls];
      if (!prev || fused > prev.fused) {
        best[cand.cls] = { fused, llrA, llrB, alternative: cand.window, label: cand.label };
      }
    }

    const classes: Record<string, any> = {};
    for (const cls of seenOrder) {
      const entry = best[cls];
      classes[cls] = {
        alternative: entry.alternative,
        label: entry.label,
        llr_log_probs: Math.max(-30, Math.min(30, entry.llrA)),
        llr_inter1: Math.max(-30, Math.min(30, entry.llrB)),
        fused: entry.fused,
      };
    }
    const flagged: Record<string, { classes: string[]; site_class: string | null }> = {};
    for (const set of ['strict', 'balanced', 'sensitive', 'very_sensitive']) {
      const hits: Array<{ cls: string; fused: number }> = [];
      for (const cls of seenOrder) {
        const siteCfg = ctx.sites?.[cls];
        const threshold = siteCfg?.thresholds?.[set];
        if (
          threshold !== undefined &&
          statusAllows(siteCfg.status, set, optIn, cls) &&
          best[cls].fused > threshold
        ) {
          hits.push({ cls, fused: best[cls].fused });
        }
      }
      const byClassOrder = hits
        .slice()
        .sort((x, y) => calibration.classes.indexOf(x.cls) - calibration.classes.indexOf(y.cls));
      const siteClass = hits
        .slice()
        .sort((x, y) => {
          if (y.fused !== x.fused) return y.fused - x.fused;
          return calibration.classes.indexOf(x.cls) - calibration.classes.indexOf(y.cls);
        })[0]?.cls ?? null;
      flagged[set] = { classes: byClassOrder.map(h => h.cls), site_class: siteClass };
      if (siteClass) mustFlag[set].push([i, siteClass]);
    }
    evaluatedSites.push({ i, window, word: pathWord[i], classes, flagged });
  }

  // Step 10: Viterbi spans on timing_log_probs.
  const spans = viterbiSpans(input.heads.timing_log_probs, path, pathWord, BLANK) as Span[];
  const spanOf = new Map<number, Span>();
  spans.forEach(s => spanOf.set(s[0], s));

  // Step 11: lengthening (madd).
  const shortVowelSpans = spans
    .filter(s => isVowel(path[s[0]]) && path[s[0]] <= 33)
    .map(s => s[2] - s[1]);
  const shortMedian = median(shortVowelSpans);
  const maddCfg = ctx.madd;
  const maddItems: any[] = [];
  if (maddCfg && shortVowelSpans.length >= (maddCfg.min_short_vowels ?? 0)) {
    for (const entry of input.lengthening) {
      const span = spanOf.get(entry.unit);
      if (!span || !shortMedian) continue;
      const ratio = (span[2] - span[1]) / shortMedian;
      const countFor = (set: string) => {
        const setCfg = maddCfg.preset_cuts?.[set]?.[entry.class] ?? maddCfg.cuts?.[entry.class] ?? maddCfg.cuts?.free;
        const r24 = setCfg?.['2|4'];
        const r46 = setCfg?.['4|6'];
        return r24 !== undefined && ratio < r24 ? 2 : r46 !== undefined && ratio < r46 ? 4 : 6;
      };
      const allowed = entry.scoring;
      const statusOk =
        statusAllows(maddCfg.status, preset, optIn, 'madd') &&
        (entry.class !== 'lazim' ||
          statusAllows((maddCfg.preset_cuts?.[preset]?.[entry.class] ?? maddCfg.cuts?.[entry.class])?.status, preset, optIn, 'lazim'));
      const flagged: Record<string, boolean> = {};
      const count: Record<string, number> = {};
      for (const set of ['strict', 'balanced']) {
        count[set] = countFor(set);
        flagged[set] = statusOk && !allowed.includes(count[set]);
      }
      maddItems.push({ i: entry.unit, class: entry.class, scoring: allowed, aared_at_stop: false, ratio, count, flagged });
    }
  }
  const madd = { short_vowel_median_frames: shortMedian, items: maddItems };

  // Step 12: qalqalah.
  const qCfg = ctx.qalqalah;
  const qValues = input.heads.attr_qalqalah;
  const qStatus = statusAllows(qCfg?.status, preset, optIn, 'qalqalah');
  const qalqalah: any[] = [];
  if (qCfg && qValues) {
    for (let i = 0; i < path.length; i++) {
      if (!QALQALAH_IDS.includes(path[i])) continue;
      if (i + 1 < path.length && isVowel(path[i + 1])) continue;
      const span = spanOf.get(i);
      if (!span) continue;
      const start = span[2] + 2;
      const end = Math.min(span[2] + 14, qValues.frames);
      if (start >= end) {
        qalqalah.push({ i, p_burst: null, flagged: { strict: false, balanced: false } });
        continue;
      }
      const sum: number[] = [];
      for (let t = start; t < end; t++) {
        const off = t * qValues.classes;
        sum.push(qValues.values[off + 1] + qValues.values[off + 2]);
      }
      const pBurst = mean(sum);
      const flagged: Record<string, boolean> = {};
      for (const set of ['strict', 'balanced']) {
        const tau = qCfg.preset_tau?.[set] ?? qCfg.tau;
        flagged[set] = qStatus && pBurst !== null && pBurst < tau;
      }
      qalqalah.push({ i, p_burst: pBurst, flagged });
    }
  }

  // Step 13: gemination.
  const gCfg = ctx.gemination;
  const gValues = input.heads.gem;
  const gStatus = statusAllows(gCfg?.status, preset, optIn, 'gemination');
  const gemination: any[] = [];
  if (gCfg && gValues) {
    for (const i of input.geminate) {
      const span = spanOf.get(i);
      if (!span) continue;
      const start = span[1];
      const end = Math.max(start + 1, span[2]);
      const vals: number[] = [];
      for (let t = start; t < end && t < gValues.frames; t++) {
        vals.push(gValues.values[t * gValues.classes + 1]);
      }
      const pHeld = mean(vals);
      const flagged: Record<string, boolean> = {};
      for (const set of ['strict', 'balanced']) {
        const tau = gCfg.preset_tau?.[set] ?? gCfg.tau;
        flagged[set] = gStatus && pHeld !== null && pHeld < tau;
      }
      gemination.push({ i, p_held: pHeld, flagged });
    }
  }

  // Step 14: per-word readout.
  const wCfg = ctx.word;
  const words: any[] = [];
  if (wCfg) {
    for (let w = 0; w < wordCount; w++) {
      const start = pathWord.indexOf(w);
      if (start < 0) continue;
      let end = start;
      while (end + 1 < path.length && pathWord[end + 1] === w) end++;
      const window = path.slice(start, end + 1);
      let bestFused = -Infinity;
      let bestLabel = '';
      let bestCls = '';
      for (const cand of candidates(window, false)) {
        yield { phase: 'words', done: w + 1, total: wordCount };
        const llrA = candidateLL(rescorerA, cand, start) - llAP;
        const llrB = candidateLL(rescorerB, cand, start) - llBP;
        const a = fusion.a[cand.cls] ?? fusion.a.default;
        let fused = a * llrA + (1 - a) * llrB;
        if (!Number.isFinite(fused)) fused = -30;
        fused = Math.max(clip[0], Math.min(clip[1], fused));
        if (fused > bestFused) {
          bestFused = fused;
          bestLabel = cand.label;
          bestCls = cand.cls;
        }
      }
      const flagged: Record<string, boolean> = {};
      for (const set of ['strict', 'general', 'beginner']) {
        const tau = Math.max(wCfg.presets?.[set]?.tau ?? Infinity, wCfg.floor ?? -Infinity);
        flagged[set] = statusAllows(wCfg.status, set, optIn, 'word') && bestFused >= tau;
      }
      words.push({ word: w, fused: bestFused, label: bestLabel, class: bestCls, flagged });
    }
  }

  return {
    path,
    path_word: pathWord,
    sites: evaluatedSites,
    words,
    spans,
    madd,
    qalqalah,
    gemination,
    must_flag: mustFlag,
  };
}

/** Synchronous drain of the steps: identical maths, used by the vectors gate. */
export function scoreTake(input: EngineInput): any {
  const steps = scoreTakeSteps(input);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** How much scoring work may run before the event loop gets a turn. */
const YIELD_INTERVAL_MS = 16;

/** How often the async drain reports progress to the UI. */
const PROGRESS_INTERVAL_MS = 250;

/**
 * Drains the steps while yielding to the event loop, so the UI, the Stop
 * button and Metro stay responsive while a long take is being scored.
 * `onProgress` receives the current pass (sites or words) as it advances.
 */
export async function scoreTakeAsync(
  input: EngineInput,
  onProgress?: (progress: ScoringProgress) => void,
): Promise<any> {
  const steps = scoreTakeSteps(input);
  let lastYield = Date.now();
  let lastProgressAt = 0;
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (onProgress && Date.now() - lastProgressAt >= PROGRESS_INTERVAL_MS) {
      lastProgressAt = Date.now();
      onProgress(step.value);
    }
    if (Date.now() - lastYield >= YIELD_INTERVAL_MS) {
      await new Promise<void>(resolve => {
        setTimeout(resolve, 0);
      });
      lastYield = Date.now();
    }
  }
}
