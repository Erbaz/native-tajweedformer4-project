import {
  feedChunk,
  initialTrackerState,
  type RenderedTrack,
  type TrackerState,
} from '../src/features/recitation/wordTracker';
import { matchScore, type ExpectedWord } from '../src/features/recitation/wordMatch';
import capturedFixture from './fixtures/ayah-2-255-units.json';

/** One distinct unit id per letter, so expected and heard streams are easy to read. */
const idOf = (ch: string) => ch.charCodeAt(0);

function expected(sequence: string): ExpectedWord[] {
  return [...sequence].map((ch, index) => ({ index, ids: [idOf(ch)] }));
}

/** Feeds cumulative unit chunks exactly as the native bridge emits them. */
function makeTracker(exp: readonly ExpectedWord[]) {
  let state: TrackerState = initialTrackerState();
  const allUnits: number[] = [];
  return {
    get state() {
      return state;
    },
    hear(units: string | readonly number[], settledUnits?: number): RenderedTrack[] {
      const list = typeof units === 'string' ? [...units].map(idOf) : units;
      allUnits.push(...list);
      const settled = settledUnits ?? allUnits.length;
      const result = feedChunk(state, allUnits, settled, exp);
      state = result.state;
      return result.tracks;
    },
  };
}

describe('multi-track word highlighter — acceptance cases', () => {
  it('case 1: going back resolves to the prior track and refocuses it', () => {
    const t = makeTracker(expected('ABCDEFG'));
    expect(t.hear('ABCDE')).toEqual([{ words: [0, 1, 2, 3, 4], slot: 0 }]);

    // Heard C after E: the new hypothesis [2] is a subsequence of [0..4], so it
    // is resolved away and track 1 is refocused (whole sequence stays highlighted).
    expect(t.hear('C')).toEqual([{ words: [0, 1, 2, 3, 4], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
    expect(t.state.active[0].id).toBe(1);
    expect(t.state.active[0].unitCursor).toBe(5);

    // Continuing D E F advances the refocused track through the second pass.
    expect(t.hear('DEF')).toEqual([{ words: [0, 1, 2, 3, 4, 5], slot: 0 }]);
    expect(t.state.active[0].unitCursor).toBe(6);
  });

  it('case 2: skipping words keeps both whole sequences highlighted', () => {
    const t = makeTracker(expected('ABCDEFGHI'));
    expect(t.hear('ABCDE')).toEqual([{ words: [0, 1, 2, 3, 4], slot: 0 }]);
    expect(t.hear('G')).toEqual([
      { words: [0, 1, 2, 3, 4], slot: 0 },
      { words: [6], slot: 1 },
    ]);

    // H and I: both tracks remain highlighted, F (5) never highlighted.
    expect(t.hear('HI')).toEqual([
      { words: [0, 1, 2, 3, 4], slot: 0 },
      { words: [6, 7, 8], slot: 1 },
    ]);
    expect(t.state.saved.length + t.state.active.length).toBe(2);
    expect(t.hear('').flatMap(x => x.words)).not.toContain(5);
  });

  it('case 3: repeated phrase keeps the prior sequence intact, no rival words merged', () => {
    const t = makeTracker(expected('ABCDABCF'));
    expect(t.hear('ABCDAB')).toEqual([{ words: [0, 1, 2, 3, 4, 5], slot: 0 }]);

    // Heard A: last-occurrence anchor (A4) is a subsequence of [0..5] → resolved
    // back to track 1, whose saved sequence is untouched.
    expect(t.hear('A')).toEqual([{ words: [0, 1, 2, 3, 4, 5], slot: 0 }]);

    // B C D: track 1 keeps its own full sequence (no rival words merged into it).
    expect(t.hear('BCD')).toEqual([{ words: [0, 1, 2, 3, 4, 5, 6], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
    expect(t.state.active[0].words).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('starts mid-ayah at the last occurrence of the first heard word', () => {
    const t = makeTracker(expected('ABCDEFGH'));
    expect(t.hear('E')).toEqual([{ words: [4], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
    expect(t.state.active[0].anchorUnit).toBe(4);
  });

  it('tolerates one substituted unit inside a word', () => {
    expect(matchScore([10, 99, 30, 40], [10, 20, 30, 40])).toBeCloseTo(0.75);
    const t = makeTracker([
      { index: 0, ids: [10, 20, 30, 40] },
      { index: 1, ids: [50] },
    ]);
    expect(t.hear([10, 99, 30])).toEqual([{ words: [0], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
    expect(t.hear([40, 50])).toEqual([{ words: [0, 1], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
    expect(t.state.active[0].unitCursor).toBe(5);
  });

  it('ignores a heard word that matches nothing in the ayah', () => {
    const t = makeTracker(expected('ABCD'));
    expect(t.hear('A')).toEqual([{ words: [0], slot: 0 }]);
    expect(t.hear('Z')).toEqual([{ words: [0], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
    expect(t.state.active[0].unitCursor).toBe(1);
    expect(t.hear('B')).toEqual([{ words: [0, 1], slot: 0 }]);
  });

  it('previews only the unsettled tail and follows decoder rewrites', () => {
    const exp = expected('ABCD');
    // A settled, B still changing: whole sequence [A] plus preview [B].
    let r = feedChunk(initialTrackerState(), [65, 66], 1, exp);
    expect(r.state.consumedUnits).toBe(1);
    expect(r.state.active[0].unitCursor).toBe(1);
    expect(r.tracks).toEqual([{ words: [0, 1], slot: 0 }]);

    // Decoder rewrites B to C: the preview moves to C, nothing is consumed.
    r = feedChunk(r.state, [65, 67], 1, exp);
    expect(r.state.consumedUnits).toBe(1);
    expect(r.tracks).toEqual([
      { words: [0], slot: 0 },
      { words: [2], slot: 1 },
    ]);

    // Decoder settles B instead and starts C: B is consumed, C is previewed.
    r = feedChunk(r.state, [65, 66, 67], 2, exp);
    expect(r.state.consumedUnits).toBe(2);
    expect(r.state.active[0].unitCursor).toBe(2);
    expect(r.tracks).toEqual([{ words: [0, 1, 2], slot: 0 }]);
  });

  it('keeps a stalled track alive while another consumes (no expiry)', () => {
    const t = makeTracker(expected('ABCDEFGH'));
    expect(t.hear('AE').map(x => x.words)).toEqual([[0], [4]]);
    expect(t.hear('F').map(x => x.words)).toEqual([[0], [4, 5]]);
    expect(t.hear('G').map(x => x.words)).toEqual([[0], [4, 5, 6]]);
    expect(t.state.active).toHaveLength(2);

    const stalled = makeTracker(expected('ABCDEFGH'));
    expect(stalled.hear('A')).toEqual([{ words: [0], slot: 0 }]);
    expect(stalled.hear('ZZZZ')).toEqual([{ words: [0], slot: 0 }]);
    expect(stalled.state.active).toHaveLength(1);
  });

  it('keeps multi-word confirmed tracks alive across skips', () => {
    const t = makeTracker(expected('ABCDEFGHIJKL'));
    t.hear('AB');
    t.hear('EF');
    t.hear('IJ');
    expect(t.hear('')).toEqual([
      { words: [0, 1], slot: 0 },
      { words: [4, 5], slot: 1 },
      { words: [8, 9], slot: 2 },
    ]);
  });

  it('keeps overlapping but distinct sequences highlighted together', () => {
    // Track 1 waits at F (5), track 2 skips ahead to G H I (6..8).
    // When track 1 later catches up through F G (0..6), the two sequences
    // overlap at word 6 but neither is a subsequence of the other.
    const t = makeTracker(expected('ABCDEFGHIJ'));
    t.hear('ABCDE');
    t.hear('GHI');
    expect(t.hear('FG')).toEqual([
      { words: [0, 1, 2, 3, 4, 5, 6], slot: 0 },
      { words: [6, 7, 8], slot: 1 },
    ]);
    expect(t.state.active).toHaveLength(2);
  });

  it('follows multi-unit words from the real 2:255 unit stream (no word bars)', () => {
    // Prefix of 2:255 from model.reference: 7 words, 34 units, no bars in decoded output.
    const words: ExpectedWord[] = [
      { index: 0, ids: [2, 31, 24, 34, 27, 33] },
      { index: 1, ids: [24, 34] },
      { index: 2, ids: [2, 32, 24, 34, 27, 31] },
      { index: 3, ids: [2, 32, 24, 34] },
      { index: 4, ids: [27, 33, 28, 31] },
      { index: 5, ids: [24, 7, 31, 29, 33] },
      { index: 6, ids: [24, 22, 31, 29, 36, 25, 33] },
    ];
    const heard = words.flatMap(w => w.ids);
    const t = makeTracker(words);
    // Feed a few units per chunk, as the SDK's 320 ms chunks do.
    for (let i = 0; i < heard.length; i += 3) {
      const tracks = t.hear(heard.slice(i, i + 3));
      expect(tracks.length).toBeGreaterThan(0);
      expect(t.state.active).toHaveLength(1);
    }
    expect(t.hear('')).toEqual([{ words: [0, 1, 2, 3, 4, 5, 6], slot: 0 }]);
  });

  it('follows a real captured 2:255 unit stream against model.reference', () => {
    const exp: ExpectedWord[] = capturedFixture.expected.map((ids, index) => ({
      index,
      ids,
    }));
    const heard = capturedFixture.captured;
    const t = makeTracker(exp);
    const maxWords: number[] = [];
    for (let i = 0; i < heard.length; i += 3) {
      const tracks = t.hear(heard.slice(i, i + 3));
      expect(tracks.length).toBeGreaterThan(0);
      maxWords.push(Math.max(...tracks.flatMap(track => track.words)));
    }
    // Reached past "لَا تَأْخُذُهُۥ سِنَةٌۭ وَلَا نَوْمٌۭ" (~word 11),
    // with whole sequences highlighted and no stuck-at-word-0 failure.
    expect(maxWords[maxWords.length - 1]).toBeGreaterThanOrEqual(10);
    expect(maxWords[0]).toBe(0);
  });

  it('intersecting candidates grow together, then the better-fitting sequence wins', () => {
    // A occurs at two places: words 0..2 = A B D, words 3..5 = A B C.
    const t = makeTracker(expected('ABDABC'));
    // Both candidate occurrences of A are highlighted simultaneously.
    expect(t.hear('A')).toEqual([
      { words: [0], slot: 0 },
      { words: [3], slot: 1 },
    ]);
    // A -> B fits both hypotheses equally: both grow.
    expect(t.hear('B')).toEqual([
      { words: [0, 1], slot: 0 },
      { words: [3, 4], slot: 1 },
    ]);
    // C fits track 3 (expects C at 5), not track 2 (expects D at 2).
    // Track 3 wins; track 2 and its highlight are dropped.
    expect(t.hear('C')).toEqual([{ words: [3, 4, 5], slot: 0 }]);
    expect(t.state.active).toHaveLength(1);
  });

  it('never rewrites or merges saved sequences when repeatedly reading from different places', () => {
    const t = makeTracker(expected('ABCDEFGHIJKLMNOP'));
    const seen = new Map<number, number[]>();
    for (const chunk of ['ABC', 'GHI', 'ABCDEF', 'GHIJK', 'ABCD']) {
      t.hear(chunk);
      for (const track of t.state.active) {
        const prev = seen.get(track.id) ?? [];
        // Append-only: a saved sequence is never shrunk or rewritten.
        expect(track.words.slice(0, prev.length)).toEqual(prev);
        // Contiguous: rival words are never merged into another track.
        for (let i = 1; i < track.words.length; i++) {
          expect(track.words[i]).toBe(track.words[i - 1] + 1);
        }
        seen.set(track.id, [...track.words]);
      }
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('saves the prior track and leaves a skipped line unhighlighted', () => {
    const exp: ExpectedWord[] = capturedFixture.expected.map((ids, index) => ({
      index,
      ids,
    }));
    const spoken = [0, 1, 2, 3, 4, 5, 6, 7, 13, 14, 15, 16].flatMap(i => exp[i].ids);
    let state = initialTrackerState();
    const allUnits: number[] = [];
    let tracks: RenderedTrack[] = [];
    for (let i = 0; i < spoken.length; i += 3) {
      allUnits.push(...spoken.slice(i, i + 3));
      const result = feedChunk(state, allUnits, allUnits.length, exp);
      state = result.state;
      tracks = result.tracks;
    }
    expect(tracks).toEqual([
      { words: [0, 1, 2, 3, 4, 5, 6, 7, 8], slot: 0 },
      { words: [13, 14, 15, 16], slot: 1 },
    ]);
    // Skipped words 9..12 are unhighlighted; prior track stays saved as is.
    expect(tracks.flatMap(track => track.words)).not.toContain(9);
    expect(tracks.flatMap(track => track.words)).not.toContain(12);
  });

  it('skips to the second wal-ardh in 2:255 and drops false candidates cleanly', () => {
    const exp: ExpectedWord[] = capturedFixture.expected.map((ids, index) => ({
      index,
      ids,
    }));
    // Recite beginning (words 0..3), skip the middle (including first wal-ardh at 18),
    // and recite second wal-ardh onward (words 43..46).
    const spoken = [0, 1, 2, 3, 43, 44, 45, 46].flatMap(i => exp[i].ids);
    const t = makeTracker(exp);
    let tracks: RenderedTrack[] = [];
    for (let i = 0; i < spoken.length; i += 3) {
      tracks = t.hear(spoken.slice(i, i + 3));
    }
    expect(tracks).toEqual([
      { words: [0, 1, 2, 3, 4], slot: 0 },
      { words: [43, 44, 45, 46], slot: 1 },
    ]);
  });

  it('does not let a stalled early track pin forward spawning or emit duplicate provisional tracks', () => {
    // Track 1 stalls at word 0; track 2 advances to word 4..5.
    // Skipping ahead to word 7 (before a repeated word 2 later in the ayah)
    // should still spawn forward at word 7 rather than being pinned to 0.
    const t = makeTracker(expected('ABCDEFGHCI'));
    t.hear('A');
    t.hear('EF');
    expect(t.hear('H')).toEqual([
      { words: [0], slot: 0 },
      { words: [4, 5], slot: 1 },
      { words: [7], slot: 2 },
    ]);

    // Unsettled preview matching track 2's cursor (word 6 = 'G') must not
    // cause track 1 or 3 to emit an extra provisional track.
    const all = ['A', 'E', 'F', 'H', 'G'].map(idOf);
    const res = feedChunk(t.state, all, 4, expected('ABCDEFGHCI'));
    expect(res.tracks).toEqual([
      { words: [0], slot: 0 },
      { words: [4, 5, 6], slot: 1 },
      { words: [7], slot: 2 },
    ]);
  });

  it('counts tolerated substitutions against fit so competing candidates resolve to the exact match', () => {
    // Skip word 1 ([99]); words 2 and 3 share 3-unit prefix [10, 20, 30] and diverge on the 4th unit.
    const exp: ExpectedWord[] = [
      { index: 0, ids: [1, 2] },
      { index: 1, ids: [99] },
      { index: 2, ids: [10, 20, 30, 40] },
      { index: 3, ids: [10, 20, 30, 50] },
    ];
    const t = makeTracker(exp);
    t.hear([1, 2]);
    // 3-unit prefix [10, 20, 30] misses word 1 and spawns both candidates (words 2 and 3) at the same heardStart.
    expect(t.hear([10, 20, 30])).toEqual([
      { words: [0], slot: 0 },
      { words: [2], slot: 1 },
      { words: [3], slot: 2 },
    ]);
    // Hearing [50] matches word 3 exactly while word 2 spends a substitution on 50 -> word 3 wins.
    expect(t.hear([50])).toEqual([
      { words: [0], slot: 0 },
      { words: [3], slot: 1 },
    ]);
    expect(t.state.active).toHaveLength(2);
    expect(t.state.active[1].anchorUnit).toBe(7);
  });

  it('continues the same track across CTC insertions/glitches between contiguous words', () => {
    const exp: ExpectedWord[] = [
      { index: 0, ids: [10, 11, 12] },
      { index: 1, ids: [20, 21, 22] },
      { index: 2, ids: [30, 31, 32] },
      { index: 3, ids: [40, 41, 42] },
      { index: 4, ids: [50, 51, 52] },
      { index: 5, ids: [60, 61, 62] },
    ];
    const t = makeTracker(exp);
    // Words 0..1 cleanly, then CTC noise/insertion [99, 98], then words 2..3, then noise, then 4..5.
    t.hear([10, 11, 12, 20, 21, 22]);
    t.hear([99, 98, 97, 96, 95, 30, 31, 32, 40, 41, 42]);
    const tracks = t.hear([99, 98, 97, 96, 95, 50, 51, 52, 60, 61, 62]);
    expect(tracks).toEqual([{ words: [0, 1, 2, 3, 4, 5], slot: 0 }]);
  });
});
