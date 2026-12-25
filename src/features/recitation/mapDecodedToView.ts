import type { HeardTake } from './types';

/**
 * Public shape of `chunk.decoded` as documented by the TajweedFormer SDK.
 * Keep all SDK-derived types confined to this mapper.
 */
export type DecodedChunk = {
  text: string;
  tokens?: ReadonlyArray<HeardTake['tokens'][number]>;
  settled?: number;
  wordCount?: number;
  activeWordIndex?: number;
  isFinal?: boolean;
};

export function mapDecodedToView(decoded: DecodedChunk): HeardTake {
  return {
    text: decoded.text,
    tokens: (decoded.tokens ?? []).map(token => ({ ...token })),
    settled: decoded.settled ?? 0,
    wordCount: decoded.wordCount ?? 0,
    activeWordIndex: decoded.activeWordIndex ?? -1,
    isFinal: decoded.isFinal ?? false,
  };
}

export const emptyTake: HeardTake = {
  text: '',
  tokens: [],
  settled: 0,
  wordCount: 0,
  activeWordIndex: -1,
  isFinal: false,
};
