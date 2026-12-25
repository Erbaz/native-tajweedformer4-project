/**
 * App-side contract for the documented calibrated feedback engine
 * (https://sdk.quranlab.ai/skills/quranlab-sdk/ref/engine.md).
 * These are our own types, not SDK API names. No scoring logic lives here yet.
 */

export type HeadMatrix = {
  name: string;
  frameMs: number;
  frames: number;
  classes: number;
  /** Row-major [frames, classes] float values. */
  values: Float32Array;
};

/** The five whole-take heads the documented engine reads. */
export type TakeHeads = {
  log_probs: HeadMatrix;
  inter1_log_probs: HeadMatrix;
  timing_log_probs: HeadMatrix;
  gem: HeadMatrix;
  attr_qalqalah: HeadMatrix;
};

export type LengtheningEntry = {
  unit: number;
  class: 'lazim' | 'muttasil' | 'free' | 'fixed2';
  scoring: number[];
  ruleId?: string;
};

/** Per-ayah reference built directly from model.reference.units() + words(). */
export type ReferenceTableEntry = {
  surah: number;
  ayah: number;
  /** Expected unit ids from model.reference.units, word bars removed. */
  units: number[];
  /** Word index of each unit in `units`. */
  wordOfUnit: number[];
  lengthening: LengtheningEntry[];
  /** Unit indices of geminate letters. */
  geminate: number[];
};

export type EngineInput = {
  heads: TakeHeads;
  /** Parsed model.calibration.json (thresholds are read from here, never from code). */
  calibration: Record<string, unknown>;
  calibrationSha256: string;
  /** Context from client.diagnose().context at the time of the take. */
  context: string;
  reference: ReferenceTableEntry;
  /** strict by default. */
  preset: 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';
  /** Checks chosen beyond `validated` (experimental/unverified), if any. */
  optInChecks: string[];
};

export type SiteFlag = {
  site: number;
  word: number;
  class: string;
  /** Alternative unit ids (the changed window). */
  alternative: number[];
  label: string;
  fused: number;
};

export type WordFlag = {
  word: number;
  class: string;
  label: string;
  value: number;
};

/** Raw whole-take payload emitted by the native bridge after `session.finish()`. */
export type TakePayload = {
  context: string;
  wordBar: number;
  tokenNames: string[];
  calibration: { json: string; sha256: string } | null;
  units: number[] | null;
  words: ReferenceWord[] | null;
  heads: Array<{
    name: string;
    frameMs: number;
    frames: number;
    classes: number;
    valuesBase64: string;
  }>;
};

export type ReferenceWord = {
  index: number;
  offset: number;
  units: number[];
  flags: Array<{
    geminate: boolean;
    qalqalahSite: boolean;
    qalqalah: number;
    ghunna: number;
    tafkheem: number;
  }>;
  madd: Array<{
    unit: number;
    maddClass: string;
    kind: string;
    allowed: number[];
    accepted: number[];
    canonical: number;
    maddLetter: boolean;
  }>;
};

export type WordReportRow = {
  wordIndex: number;
  arabicWord: string;
  notes: string[];
};

export type ScoringReportData = {
  preset: string;
  available: boolean;
  partial?: boolean;
  rows: WordReportRow[];
  calibrationSha256: string | null;
};

export type EngineResult = {
  sites: SiteFlag[];
  words: WordFlag[];
  /** [unitIndex, firstFrame, frameAfterLast] on the 20 ms timing head. */
  spans: Array<[number, number, number]>;
  madd: Array<{ unit: number; class: string; ratio: number | null; count: number | null; flagged: boolean }>;
  qalqalah: Array<{ unit: number; pBurst: number | null; flagged: boolean }>;
  gemination: Array<{ unit: number; pHeld: number | null; flagged: boolean }>;
};
