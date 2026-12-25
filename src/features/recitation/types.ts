/** One ayah from the app's data file. Text is loaded from data, never from memory. */
export type AyahRecord = {
  surah: number;
  ayah: number;
  surahName: string;
  text: string;
};

/** One decoded token, using the field names documented for `chunk.decoded.tokens`. */
export type HeardToken = {
  id: number;
  name: string;
  firstMs: number;
  peakMs: number;
  lastMs: number;
  confidence: number;
};

/** Read-only view of what the SDK heard in a take. */
export type HeardTake = {
  text: string;
  tokens: HeardToken[];
  settled: number;
  wordCount: number;
  activeWordIndex: number;
  isFinal: boolean;
};

export type RecitationStatus = 'idle' | 'listening' | 'error';
