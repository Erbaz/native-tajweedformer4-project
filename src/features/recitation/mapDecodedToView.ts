import type { HeardTake } from './types';

/** Chunk payload shaped like the SDK's documented `chunk.decoded` fields. */
export type DecodedChunk = {
  text: string;
  tokens?: ReadonlyArray<HeardTake['tokens'][number]>;
  /** Non-bar decoded unit ids (word-bar tokens removed), in order. */
  units?: ReadonlyArray<number>;
  /** How many leading units of `units` are settled (no longer rewritten). */
  settledUnits?: number;
  settled?: number;
  isFinal?: boolean;
};

export function mapDecodedToView(decoded: DecodedChunk): HeardTake {
  return {
    text: decoded.text,
    tokens: (decoded.tokens ?? []).map(token => ({ ...token })),
    units: (decoded.units ?? []).slice(),
    settledUnits: decoded.settledUnits ?? 0,
    settled: decoded.settled ?? 0,
    isFinal: decoded.isFinal ?? false,
  };
}

export const emptyTake: HeardTake = {
  text: '',
  tokens: [],
  units: [],
  settledUnits: 0,
  settled: 0,
  isFinal: false,
};
