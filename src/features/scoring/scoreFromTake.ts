/* eslint-disable no-bitwise */
import { splitAyahWords } from '../recitation/ayahWords';
import type { AyahRecord } from '../recitation/types';
import { scoreTakeAsync, type ScoringProgress } from './engine';
import type { ScoringReportData, TakePayload, WordReportRow } from './types';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function decodeBase64(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let out = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]);
    const b = B64.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : B64.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : B64.indexOf(clean[i + 3]);
    bytes[out++] = (a << 2) | (b >> 4);
    if (clean[i + 2] !== '=') bytes[out++] = ((b & 15) << 4) | (c >> 2);
    if (clean[i + 3] !== '=') bytes[out++] = ((c & 3) << 6) | d;
  }
  return bytes;
}

export function floatsFromBase64(input: string): Float32Array {
  const bytes = decodeBase64(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(Math.floor(bytes.byteLength / 4));
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

function arabicWords(ayah: AyahRecord): string[] {
  return splitAyahWords(ayah.text);
}

/**
 * Calibrated word-by-word report from the whole take. Never invents a score.
 * Async: the engine yields to the event loop while it scores, so the JS thread
 * stays responsive on long takes.
 */
export async function reportFromTake(
  payload: TakePayload,
  ayah: AyahRecord,
  onProgress?: (progress: ScoringProgress) => void,
): Promise<ScoringReportData> {
  const arabic = arabicWords(ayah);
  const rows: WordReportRow[] = arabic.map((word, wordIndex) => ({
    wordIndex,
    arabicWord: word,
    notes: [],
  }));
  const base = {
    preset: 'strict',
    rows,
    calibrationSha256: payload.calibration?.sha256 ?? null,
  };

  if (!payload.calibration || !payload.units || !payload.words) {
    return { ...base, available: false };
  }

  const heads: Record<string, any> = {};
  for (const head of payload.heads) {
    heads[head.name] = {
      frames: head.frames,
      classes: head.classes,
      values: floatsFromBase64(head.valuesBase64),
    };
  }
  const required = ['log_probs', 'inter1_log_probs', 'timing_log_probs', 'gem', 'attr_qalqalah'];
  if (required.some(name => !heads[name])) return { ...base, available: false };

  const wordsWithBars: number[] = [];
  let wordIndex = 0;
  for (const unit of payload.units) {
    if (unit === payload.wordBar) {
      wordsWithBars.push(wordIndex);
      wordIndex++;
    } else {
      wordsWithBars.push(wordIndex);
    }
  }

  const lengthening: Array<{ unit: number; class: string; scoring: number[] }> = [];
  const geminate: number[] = [];
  let offset = 0;
  if (payload.words) {
    for (const word of payload.words) {
      for (const madd of word.madd) {
        lengthening.push({
          unit: offset + madd.unit,
          class: madd.maddClass.toLowerCase(),
          scoring: madd.allowed,
        });
      }
      word.flags.forEach((flag, i) => {
        if (flag.geminate) geminate.push(offset + i);
      });
      offset += word.units.length;
    }
  }

  const startedAt = Date.now();
  const result = await scoreTakeAsync(
    {
      heads,
      calibration: JSON.parse(payload.calibration.json),
      context: payload.context,
      units: payload.units,
      words: wordsWithBars,
      lengthening,
      geminate,
      preset: 'strict',
      optIn: [],
      wordPreset: 'strict',
    },
    onProgress,
  );
  console.log(
    `[scoring] ${(payload.units ?? []).length} units, ${heads.log_probs.frames} frames scored in ${Date.now() - startedAt} ms`,
  );

  const names = payload.tokenNames;
  const nameOf = (id: number) => names[id] ?? String(id);
  const addNote = (word: number, note: string) => {
    const row = rows[word];
    if (row && !row.notes.includes(note)) row.notes.push(note);
  };

  const pathWord: number[] = result.path_word;
  for (const site of result.sites) {
    const cls = site.flagged.strict?.site_class;
    if (!cls) continue;
    const top = site.classes[cls];
    if (top?.alternative?.length) {
      addNote(
        pathWord[site.i] ?? 0,
        `${cls}: heard ${top.alternative.map(nameOf).join(' ')} where the ayah has ${site.window.map(nameOf).join(' ')}`,
      );
    } else {
      addNote(pathWord[site.i] ?? 0, cls);
    }
  }
  for (const item of result.madd.items) {
    if (!item.flagged.strict) continue;
    addNote(pathWord[item.i] ?? 0, `madd (${item.class}): held ${item.count.strict}, allowed ${item.scoring.join('/')}`);
  }
  for (const item of result.qalqalah) {
    if (item.flagged.strict) addNote(pathWord[item.i] ?? 0, 'qalqalah not heard');
  }
  for (const item of result.gemination) {
    if (item.flagged.strict) addNote(pathWord[item.i] ?? 0, 'shadda not heard');
  }
  for (const item of result.words) {
    if (item.flagged.strict && rows[item.word]?.notes.length === 0) {
      addNote(item.word, 'word check flagged');
    }
  }

  return { ...base, available: true, partial: !payload.words };
}
