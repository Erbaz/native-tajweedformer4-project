/**
 * Simplified multi-track word highlighter, driven by the SDK's decoded unit
 * stream rather than `decoded.words` (live CTC often emits no word bars).
 *
 * State is split into two simple parts:
 * - `saved`: immutable word sequences from earlier recited sections.
 * - `active`: live hypotheses following current audio. An active track that
 *   stalls (`misses >= TENTATIVE_MISS_LIMIT`) is frozen into `saved` if it
 *   covered at least `MIN_CONFIRM_WORDS` words, or dropped as a false start.
 *
 * Position-following only: no React, no SDK imports, no judgements.
 */
import {
  MATCH_TOLERANCE,
  matchScore,
  type ExpectedWord,
} from './wordMatch';

export type ActiveTrack = {
  id: number;
  anchorUnit: number;
  unitCursor: number;
  highlight: number | null;
  words: number[];
  wordMistakes: number;
  misses: number;
  heardStart: number;
  totalMisses: number;
};

export type TrackerState = {
  /** Confirmed word sequences from earlier in the take (immutable). */
  saved: number[][];
  /** Live hypotheses following current audio. */
  active: ActiveTrack[];
  /** How many leading settled heard units have been consumed. */
  consumedUnits: number;
  nextId: number;
};

/** One live highlightable sequence and its color slot. */
export type RenderedTrack = { words: number[]; slot: number };

export const MAX_ANCHOR_WINDOW = 6;
export const MAX_CANDIDATES = 3;
export const RESOLVE_MISS_MARGIN = 1;
export const MIN_CONFIRM_WORDS = 2;
export const MIN_CONFIRM_UNITS = 6;
export const TENTATIVE_MISS_LIMIT = 5;

type ExpectedIndex = {
  units: number[];
  unitWord: number[];
  wordEnd: number[];
  maxWordLength: number;
};

const expectedIndexCache = new WeakMap<readonly ExpectedWord[], ExpectedIndex>();

function indexExpected(expected: readonly ExpectedWord[]): ExpectedIndex {
  const cached = expectedIndexCache.get(expected);
  if (cached) return cached;
  const units: number[] = [];
  const unitWord: number[] = [];
  const wordEnd: number[] = [];
  let maxWordLength = 0;
  expected.forEach((word, wordIndex) => {
    for (const id of word.ids) {
      units.push(id);
      unitWord.push(wordIndex);
    }
    wordEnd.push(units.length);
    maxWordLength = Math.max(maxWordLength, word.ids.length);
  });
  const built = { units, unitWord, wordEnd, maxWordLength };
  expectedIndexCache.set(expected, built);
  return built;
}

function allowedMistakes(wordLength: number): number {
  return Math.max(0, Math.floor(wordLength * (1 - MATCH_TOLERANCE) + 1e-9));
}

export function initialTrackerState(): TrackerState {
  return { saved: [], active: [], consumedUnits: 0, nextId: 1 };
}

/**
 * Feed one chunk's cumulative heard units. Newly settled units advance the
 * tracker; the unsettled tail only previews the next word.
 */
export function feedChunk(
  state: TrackerState,
  allUnits: readonly number[],
  settledUnits: number,
  expected: readonly ExpectedWord[] | null,
): { state: TrackerState; tracks: RenderedTrack[] } {
  if (expected == null || expected.length === 0 || allUnits.length === 0) {
    return { state, tracks: [] };
  }
  const idx = indexExpected(expected);
  const settled = Math.min(settledUnits, allUnits.length);
  let next = state;
  for (let i = next.consumedUnits; i < settled; i++) {
    next = processUnit(next, allUnits, i, idx);
  }
  if (settled > next.consumedUnits) {
    next = { ...next, consumedUnits: settled };
  }
  const preview = settled < allUnits.length ? allUnits.slice(settled) : null;
  return { state: next, tracks: renderTracks(next, preview, idx) };
}

function processUnit(
  state: TrackerState,
  allUnits: readonly number[],
  at: number,
  idx: ExpectedIndex,
): TrackerState {
  const u = allUnits[at];
  const saved = state.saved.map(seq => [...seq]);
  const active = state.active.map(t => ({ ...t, words: [...t.words] }));
  const took = new Set<number>();

  // 1. Consume on active tracks.
  for (const t of active) {
    const c = t.unitCursor;
    const prevWord = t.highlight;
    const word = idx.unitWord[Math.min(c, idx.units.length - 1)];
    const wordLength =
      word == null ? 0 : idx.wordEnd[word] - (word > 0 ? idx.wordEnd[word - 1] : 0);
    const exact = c < idx.units.length && u === idx.units[c];
    const deletion =
      c + 1 < idx.units.length &&
      idx.unitWord[c] === idx.unitWord[c + 1] &&
      u === idx.units[c + 1];
    const mistakesInWord = word === prevWord ? t.wordMistakes : 0;
    const substitution =
      !exact && !deletion && c < idx.units.length && mistakesInWord < allowedMistakes(wordLength);
    if (!exact && !deletion && !substitution) continue;

    t.unitCursor = exact ? c + 1 : deletion ? c + 2 : c + 1;
    t.misses = 0;
    if (substitution) {
      t.totalMisses += 1;
      t.wordMistakes = mistakesInWord + 1;
    } else {
      t.wordMistakes = word === prevWord ? mistakesInWord : 0;
    }
    recordWord(t, t.unitCursor, idx);
    took.add(t.id);
  }

  for (const t of active) {
    if (!took.has(t.id)) {
      t.misses += 1;
      t.totalMisses += 1;
    }
  }

  // 2. Spawn if no active track consumed `u`.
  let nextId = state.nextId;
  if (took.size === 0) {
    const forwardCursor =
      active.length > 0 ? Math.max(...active.map(t => t.unitCursor)) : 0;
    const spawn = findSpawn(allUnits, at, idx, forwardCursor);
    if (spawn !== null) {
      for (const start of spawn.starts) {
        const firstWord = idx.unitWord[start];
        const nextCursor = Math.min(start + spawn.matched, idx.units.length);

        // If this match begins right at the next word after a stalled
        // existing track (e.g. after a CTC insertion/deletion
        // desynchronized the cursor), continue that track instead of
        // splitting a contiguous sequence into multiple colored tracks.
        const contActive = active.find(
          t =>
            t.misses > 0 &&
            t.words.length > 0 &&
            t.words[t.words.length - 1] + 1 === firstWord,
        );
        if (contActive) {
          contActive.unitCursor = nextCursor;
          contActive.misses = 0;
          contActive.wordMistakes = 0;
          for (let pos = start; pos < nextCursor; pos++) {
            recordWord(contActive, pos + 1, idx);
          }
          continue;
        }

        const savedIdx = saved.findIndex(
          s => s.length > 0 && s[s.length - 1] + 1 === firstWord,
        );
        if (savedIdx >= 0) {
          const resumedWords = saved.splice(savedIdx, 1)[0];
          const track: ActiveTrack = {
            id: nextId++,
            anchorUnit: start,
            unitCursor: nextCursor,
            highlight: resumedWords[resumedWords.length - 1],
            words: resumedWords,
            wordMistakes: 0,
            misses: 0,
            heardStart: at,
            totalMisses: 0,
          };
          for (let pos = start; pos < nextCursor; pos++) {
            recordWord(track, pos + 1, idx);
          }
          active.push(track);
          continue;
        }

        const track: ActiveTrack = {
          id: nextId++,
          anchorUnit: start,
          unitCursor: nextCursor,
          highlight: null,
          words: [],
          wordMistakes: 0,
          misses: 0,
          heardStart: at,
          totalMisses: 0,
        };
        for (let pos = start; pos < track.unitCursor; pos++) {
          recordWord(track, pos + 1, idx);
        }
        active.push(track);
      }
    }
  }

  // 3. Resolve competing active candidates & retire stalled tracks.
  const remaining = resolveActive(active, saved, idx);
  return {
    saved,
    active: remaining,
    consumedUnits: state.consumedUnits,
    nextId,
  };
}

function findSpawn(
  allUnits: readonly number[],
  at: number,
  idx: ExpectedIndex,
  forwardCursor: number,
): { starts: number[]; matched: number } | null {
  const maxLen = Math.min(3, at + 1);
  // In multi-unit ayahs, require at least 3 units after take start so common
  // 2-unit prefixes (e.g. "wa-") do not spawn false candidates.
  const minLen = idx.maxWordLength > 1 && at > 0 ? Math.min(3, maxLen) : 1;

  for (let len = maxLen; len >= minLen; len--) {
    const window = allUnits.slice(at - len + 1, at + 1);
    const all = occurrences(window, idx);
    const forward = all.filter(p => p >= forwardCursor);
    if (forward.length > 0) {
      const distinctive = len > 1 || idx.maxWordLength === 1;
      // Prefer the latest occurrences when capped so end-of-ayah skips are kept.
      const picked = distinctive ? forward.slice(-MAX_CANDIDATES) : [forward[0]];
      return { starts: picked, matched: len };
    }
    if (forwardCursor === 0 && all.length > 0) {
      return { starts: [all[0]], matched: len };
    }
  }

  // Backtrack behind active cursors: last occurrence of the window.
  for (let len = minLen; len <= maxLen; len++) {
    const window = allUnits.slice(at - len + 1, at + 1);
    const all = occurrences(window, idx);
    if (all.length > 0) return { starts: [all[all.length - 1]], matched: len };
  }
  return null;
}

function resolveActive(
  active: ActiveTrack[],
  saved: number[][],
  idx: ExpectedIndex,
): ActiveTrack[] {
  const sorted = [...active].sort((a, b) => a.id - b.id);

  // Drop `heardStart` siblings that fall behind on cumulative fit.
  const dropFit = new Set<number>();
  for (const a of sorted) {
    for (const b of sorted) {
      if (a.id === b.id) continue;
      if (a.heardStart !== b.heardStart || a.anchorUnit === b.anchorUnit) continue;
      if (b.totalMisses >= a.totalMisses + RESOLVE_MISS_MARGIN) dropFit.add(b.id);
    }
  }
  const afterFit = sorted.filter(t => !dropFit.has(t.id));

  const groupCounts = new Map<number, number>();
  for (const t of afterFit) {
    groupCounts.set(t.heardStart, (groupCounts.get(t.heardStart) ?? 0) + 1);
  }

  const kept: ActiveTrack[] = [];
  for (const t of afterFit) {
    const hasSiblings = (groupCounts.get(t.heardStart) ?? 0) > 1;
    // Drop redundant subsequence tracks once they have no unresolved siblings.
    if (
      !hasSiblings &&
      (saved.some(s => isSubsequence(t.words, s)) ||
        kept.some(e => isSubsequence(t.words, e.words)))
    ) {
      continue;
    }
    // Retire stalled tracks: freeze confirmed sections into `saved`, drop false starts.
    // Requiring both word count and unit span prevents a 2-unit match straddling
    // a word boundary from freezing as a confirmed section.
    if (t.misses >= TENTATIVE_MISS_LIMIT) {
      const confirmed =
        t.words.length >= MIN_CONFIRM_WORDS &&
        (idx.maxWordLength === 1 || t.unitCursor - t.anchorUnit >= MIN_CONFIRM_UNITS);
      if (confirmed) {
        saved.push(t.words);
      }
      continue;
    }
    kept.push(t);
  }
  return kept;
}

function occurrences(heard: readonly number[], idx: ExpectedIndex): number[] {
  const out: number[] = [];
  for (let p = 0; p + heard.length <= idx.units.length; p++) {
    if (matchScore(heard, idx.units.slice(p, p + heard.length)) >= MATCH_TOLERANCE) {
      out.push(p);
    }
  }
  return out;
}

function bestOccurrence(
  heard: readonly number[],
  idx: ExpectedIndex,
): { start: number; matched: number; score: number } | null {
  let best: { start: number; matched: number; score: number } | null = null;
  for (let p = 0; p + heard.length <= idx.units.length; p++) {
    const score = matchScore(heard, idx.units.slice(p, p + heard.length));
    if (score < MATCH_TOLERANCE) continue;
    if (
      best === null ||
      score > best.score + 1e-9 ||
      (Math.abs(score - best.score) <= 1e-9 && p >= best.start)
    ) {
      best = { start: p, matched: heard.length, score };
    }
  }
  return best;
}

function recordWord(t: ActiveTrack, unitEnd: number, idx: ExpectedIndex) {
  if (unitEnd === 0) return;
  const word = idx.unitWord[Math.min(unitEnd, idx.units.length) - 1];
  if (word == null || word === t.highlight) return;
  t.words.push(word);
  t.highlight = word;
}

function isSubsequence(sub: readonly number[], sup: readonly number[]): boolean {
  if (sub.length === 0) return false;
  let j = 0;
  for (const value of sub) {
    while (j < sup.length && sup[j] !== value) j++;
    if (j === sup.length) return false;
    j++;
  }
  return true;
}

function renderTracks(
  state: TrackerState,
  preview: readonly number[] | null,
  idx: ExpectedIndex,
): RenderedTrack[] {
  const out: RenderedTrack[] = state.saved.map((words, slot) => ({
    words: [...words],
    slot,
  }));

  const tail =
    preview !== null && preview.length > 0
      ? preview.slice(0, MAX_ANCHOR_WINDOW)
      : null;
  let anyMatchedAtCursor = false;

  for (const t of [...state.active].sort((a, b) => a.id - b.id)) {
    const words = [...t.words];
    if (tail !== null) {
      const near = bestOccurrenceNear(tail, idx, t.unitCursor);
      if (near !== null && near.start === t.unitCursor) {
        anyMatchedAtCursor = true;
        const word =
          idx.unitWord[Math.min(near.start + near.matched, idx.units.length) - 1];
        if (word != null && !words.includes(word)) words.push(word);
      }
    }
    out.push({ words, slot: out.length });
  }

  if (tail !== null && !anyMatchedAtCursor) {
    const occurrence = bestOccurrence(tail, idx);
    if (occurrence !== null) {
      const word =
        idx.unitWord[
        Math.min(occurrence.start + occurrence.matched, idx.units.length) - 1
        ];
      if (word != null) out.push({ words: [word], slot: out.length });
    }
  }
  return out;
}

function bestOccurrenceNear(
  heard: readonly number[],
  idx: ExpectedIndex,
  near: number,
): { start: number; matched: number } | null {
  let best: { start: number; matched: number; score: number } | null = null;
  const lo = Math.max(0, near - MAX_ANCHOR_WINDOW);
  const hi = Math.min(idx.units.length - heard.length, near + MAX_ANCHOR_WINDOW);
  for (let p = lo; p <= hi; p++) {
    const score = matchScore(heard, idx.units.slice(p, p + heard.length));
    if (score < MATCH_TOLERANCE) continue;
    if (best === null || score > best.score + 1e-9) {
      best = { start: p, matched: heard.length, score };
    }
  }
  return best;
}
