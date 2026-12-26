/**
 * Multi-track word highlighter (docs/word-tracker-plan.md, section 3), driven by
 * the SDK's decoded unit stream rather than `decoded.words` (live CTC often emits
 * no word bars, so `decoded.words` can be one word spanning the whole take).
 *
 * A track is one hypothesis of where in the expected unit sequence the reciter
 * currently is; it highlights its **whole traversed word sequence**, not just
 * the current word. Tracks persist across breaks and out-of-order recitation:
 * a later track is removed only when its sequence is a subsequence of an
 * earlier track's sequence, in which case the earlier track is refocused.
 * This is position-following only: it never marks anything right or wrong.
 *
 * Pure reducer: no React, no SDK imports.
 */
import {
  MATCH_TOLERANCE,
  matchScore,
  type ExpectedWord,
} from './wordMatch';

export type Track = {
  id: number;
  /** Expected unit index this track started at. */
  anchorUnit: number;
  /** Expected unit index the track expects to hear next. */
  unitCursor: number;
  /** Expected word last reached; the end of this track's sequence. */
  highlight: number | null;
  /** Expected word indices consumed, in order (this track's sequence). */
  history: number[];
  /** Substitutions spent inside the current expected word. */
  wordMistakes: number;
  /** Consecutive settled units that fitted nowhere on this track. */
  misses: number;
  /** Settled heard-unit index where this track began (for competition grouping). */
  heardStart: number;
  /** Cumulative settled units this track could not explain (its fit over the take). */
  totalMisses: number;
};

export type TrackerState = {
  tracks: Track[];
  /** How many leading heard units have been consumed (settled only). */
  consumedUnits: number;
  nextId: number;
};

/** One live hypothesis: all expected words it traverses, in its color slot. */
export type RenderedTrack = { words: number[]; slot: number };

/** Longest recent heard unit window used to find an occurrence to anchor at. */
export const MAX_ANCHOR_WINDOW = 6;
/** Cumulative-miss advantage needed for one competing track to win. */
export const RESOLVE_MISS_MARGIN = 1;
/** Maximum competing candidate tracks spawned on the same heard unit. */
export const MAX_CANDIDATES = 3;

type ExpectedIndex = {
  units: number[];
  /** Expected unit index -> expected word index. */
  unitWord: number[];
  /** Expected word index -> exclusive end unit index. */
  wordEnd: number[];
  /** Longest expected word, in units. */
  maxWordLength: number;
};

function indexExpected(expected: readonly ExpectedWord[]): ExpectedIndex {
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
  return { units, unitWord, wordEnd, maxWordLength };
}

/** Substitutions tolerated inside a word, matching the 0.7 position heuristic. */
function allowedMistakes(wordLength: number): number {
  return Math.max(0, Math.floor(wordLength * (1 - MATCH_TOLERANCE) + 1e-9));
}

export function initialTrackerState(): TrackerState {
  return { tracks: [], consumedUnits: 0, nextId: 1 };
}

/**
 * Feed one chunk's cumulative heard units. Newly settled units are consumed;
 * the unsettled tail only previews highlights and is never consumed.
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

/** The plan's rules for one settled heard unit. */
function processUnit(
  state: TrackerState,
  allUnits: readonly number[],
  at: number,
  idx: ExpectedIndex,
): TrackerState {
  const u = allUnits[at];
  const tracks = state.tracks.map(cloneTrack);
  const took = new Set<number>();

  // 1. Consume: exact unit, one-unit deletion within a word, or a substitution
  // within the current expected word's tolerance budget.
  for (const t of tracks) {
    const c = t.unitCursor;
    const word = idx.unitWord[Math.min(c, idx.units.length - 1)];
    const wordLength =
      word == null ? 0 : idx.wordEnd[word] - (word > 0 ? idx.wordEnd[word - 1] : 0);
    const exact = c < idx.units.length && u === idx.units[c];
    // A dropped unit is only tolerated inside the same expected word; skipping
    // a whole word is a break that must spawn another track.
    const deletion =
      c + 1 < idx.units.length &&
      idx.unitWord[c] === idx.unitWord[c + 1] &&
      u === idx.units[c + 1];
    const substitution = c < idx.units.length && t.wordMistakes < allowedMistakes(wordLength);
    if (!exact && !deletion && !substitution) continue;
    t.unitCursor = exact ? c + 1 : deletion ? c + 2 : c + 1;
    t.misses = 0;
    t.wordMistakes = exact || deletion ? 0 : t.wordMistakes + 1;
    recordWord(t, t.unitCursor, idx);
    took.add(t.id);
  }

  // 2. A missed unit is never rewritten into a prior track: saved sequences
  // stay intact, and a repeat from another place gets its own candidate track.

  for (const t of tracks) {
    if (!took.has(t.id)) {
      t.misses += 1;
      t.totalMisses += 1;
    }
  }

  // 3. Spawn: nobody took the unit; anchor candidate tracks at the matching
  // occurrences at or after the stalled tracks' cursors (so skipped words stay
  // unhighlighted and prior tracks stay saved). Distinctive windows can spawn
  // several competing candidates on the same heard unit.
  const minCursor = tracks.length > 0 ? Math.min(...tracks.map(t => t.unitCursor)) : 0;
  const spawnCandidate = findSpawn(allUnits, at, idx, minCursor);
  let nextId = state.nextId;
  if (took.size === 0 && spawnCandidate !== null) {
    for (const start of spawnCandidate.starts) {
      const track: Track = {
        id: nextId++,
        anchorUnit: start,
        unitCursor: start,
        highlight: null,
        history: [],
        wordMistakes: 0,
        misses: 0,
        heardStart: at,
        totalMisses: 0,
      };
      reanchor(track, start, spawnCandidate.matched, idx);
      tracks.push(track);
    }
  }

  // 4. Resolve intersecting tracks: subsequence containment, then best fit.
  return {
    tracks: resolveTracks(tracks),
    consumedUnits: state.consumedUnits,
    nextId,
  };
}

/**
 * Candidate expected anchors for the longest short (<= 3 units) window ending
 * at `at`, at or after `minCursor`. A distinctive window can yield several
 * competing candidates; a single unit in a multi-unit ayah yields one. Falls
 * back to the last occurrence globally so a deliberate repeat back can still
 * anchor behind the stalled tracks.
 */
function findSpawn(
  allUnits: readonly number[],
  at: number,
  idx: ExpectedIndex,
  minCursor: number,
): { starts: number[]; matched: number } | null {
  const maxLen = Math.min(3, at + 1);
  // A single phonetic unit is not distinctive in a multi-unit ayah; wait for a
  // second unit before spawning a new forward track (take start is len 1).
  const minLen = idx.maxWordLength > 1 && at > 0 ? Math.min(2, maxLen) : 1;
  for (let len = maxLen; len >= minLen; len--) {
    const window = allUnits.slice(at - len + 1, at + 1);
    const all = occurrences(window, idx);
    const forward = all.filter(p => p >= minCursor);
    if (forward.length > 0) {
      const distinctive = len > 1 || idx.maxWordLength === 1;
      return {
        starts: distinctive ? forward.slice(0, MAX_CANDIDATES) : [forward[0]],
        matched: len,
      };
    }
    if (minCursor === 0 && all.length > 0) {
      return { starts: [all[0]], matched: len };
    }
  }
  // Backtrack behind a stalled cursor (case 1): last occurrence of a short window.
  for (let len = minLen; len <= maxLen; len++) {
    const window = allUnits.slice(at - len + 1, at + 1);
    const all = occurrences(window, idx);
    if (all.length > 0) return { starts: [all[all.length - 1]], matched: len };
  }
  return null;
}

/** All start positions of `heard` in the expected units at or above tolerance. */
function occurrences(heard: readonly number[], idx: ExpectedIndex): number[] {
  const out: number[] = [];
  for (let p = 0; p + heard.length <= idx.units.length; p++) {
    if (matchScore(heard, idx.units.slice(p, p + heard.length)) >= MATCH_TOLERANCE) {
      out.push(p);
    }
  }
  return out;
}

/** Last occurrence of `heard` in the expected units at or above tolerance. */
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

/** Move a track's anchor, cursor, history and highlight to an occurrence. */
function reanchor(t: Track, start: number, matched: number, idx: ExpectedIndex) {
  t.anchorUnit = start;
  t.unitCursor = Math.min(start + matched, idx.units.length);
  t.history = [];
  t.highlight = null;
  t.wordMistakes = 0;
  t.misses = 0;
  for (let u = start; u < t.unitCursor; u++) recordWord(t, u + 1, idx);
}

function recordWord(t: Track, unitEnd: number, idx: ExpectedIndex) {
  if (unitEnd === 0) return;
  const word = idx.unitWord[Math.min(unitEnd, idx.units.length) - 1];
  if (word == null || word === t.highlight) return;
  t.history.push(word);
  t.highlight = word;
}

/** `sub` is a subsequence of `sup` (both are ordered sequences of word indices). */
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

/**
 * Resolve intersecting tracks in two ordered steps, on every settled unit:
 * 1. Containment: a later track whose sequence is a subsequence of an earlier
 *    track's sequence is removed and the earlier track is refocused.
 * 2. Fit: competing tracks (those that began on the same settled heard unit at
 *    different expected anchors) grow together while tied; once one explains
 *    `RESOLVE_MISS_MARGIN` more heard units than another, the worse-fitting
 *    track is dropped and the winner keeps its id and color.
 * Tracks that began on different heard units (e.g. after a skip) never compete
 * on fit — both stay highlighted.
 */
function resolveTracks(tracks: Track[]): Track[] {
  const kept: Track[] = [];
  for (const t of [...tracks].sort((a, b) => a.id - b.id)) {
    // Refocus by removing the contained rival only — never copy its words or
    // cursor into the prior track.
    if (kept.some(e => isSubsequence(t.history, e.history))) continue;
    kept.push(t);
  }
  const drop = new Set<number>();
  for (const a of kept) {
    for (const b of kept) {
      if (a.id === b.id) continue;
      // Competing hypotheses: same heard starting unit, different expected anchor.
      if (a.heardStart !== b.heardStart || a.anchorUnit === b.anchorUnit) continue;
      if (b.totalMisses >= a.totalMisses + RESOLVE_MISS_MARGIN) drop.add(b.id);
    }
  }
  return kept.filter(t => !drop.has(t.id));
}

function cloneTrack(t: Track): Track {
  return { ...t, history: [...t.history] };
}

/** Live tracks in slot order, each highlighting its whole traversed sequence. */
function renderTracks(
  state: TrackerState,
  preview: readonly number[] | null,
  idx: ExpectedIndex,
): RenderedTrack[] {
  const live = [...state.tracks].sort((a, b) => a.id - b.id);
  const out: RenderedTrack[] = [];
  let provisional: number[] | null = null;
  for (const t of live) {
    const words = [...t.history];
    if (preview !== null && preview.length > 0) {
      const tail = preview.slice(0, MAX_ANCHOR_WINDOW);
      const near = bestOccurrenceNear(tail, idx, t.unitCursor);
      if (near !== null && near.start === t.unitCursor) {
        const word = idx.unitWord[Math.min(near.start + near.matched, idx.units.length) - 1];
        if (word != null && !words.includes(word)) words.push(word);
      } else if (provisional === null) {
        const occurrence = near ?? bestOccurrence(tail, idx);
        if (occurrence !== null) {
          provisional = [
            idx.unitWord[Math.min(occurrence.start + occurrence.matched, idx.units.length) - 1],
          ];
        }
      }
    }
    out.push({ words, slot: out.length });
  }
  if (provisional !== null) out.push({ words: provisional, slot: out.length });
  return out;
}

/** Best occurrence of `heard` starting within a small window of `near`. */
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
