import { scoreTake } from '../src/features/scoring/engine';
import { floatsFromBase64 } from '../src/features/scoring/scoreFromTake';
import vectors from './fixtures/engine-vectors-4.0.json';

const tol = (vectors as any).tolerance;

function setPath(obj: any, path: string[], value: any) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (cur[key] === undefined || cur[key] === null) cur[key] = {};
    cur = cur[key];
  }
  cur[path[path.length - 1]] = value;
}

function decodeHead(raw: any): any {
  return {
    frames: raw.frames,
    classes: raw.classes,
    values: floatsFromBase64(raw.float32le_base64),
  };
}

function resolveHeads(caseData: any, byId: Map<string, any>): Record<string, any> {
  const source = caseData.heads
    ? caseData
    : byId.get(caseData.heads_from);
  if (!source?.heads) throw new Error(`No heads for ${caseData.id}`);
  return Object.fromEntries(
    Object.entries(source.heads).map(([name, raw]) => [name, decodeHead(raw)]),
  );
}

test('published calibration vectors match the index sha256', () => {
  const crypto = require('crypto');
  const hash = crypto
    .createHash('sha256')
    .update((vectors as any).calibration)
    .digest('hex');
  expect(hash).toBe('747b7b4cff040efbd46b2ef709f9344c35771b109a4ca1bee1e52b65a5bd991c');
});

describe('documented engine vectors (v4.0)', () => {
  const cases = (vectors as any).cases.filter((c: any) => c.heads || c.heads_from);
  const byId = new Map<string, any>(
    (vectors as any).cases.map((c: any) => [c.id, c]),
  );

  test('all cases with heads', () => {
    expect(cases.length).toBe(29);
    for (const c of cases) {
      const calibration = JSON.parse((vectors as any).calibration);
      for (const [path, value] of Object.entries(c.calibration_changes ?? {})) {
        setPath(calibration, path.split('.'), value);
      }
      const result = scoreTake({
        heads: resolveHeads(c, byId),
        calibration,
        context: c.context,
        units: c.input.units,
        words: c.input.words,
        lengthening: c.input.lengthening,
        geminate: c.input.geminate,
        preset: 'strict',
        optIn: c.opt_in ?? [],
      });

      expect(result.path).toEqual(c.path);
      expect(result.path_word).toEqual(c.path_word);
      expect(result.spans).toEqual(c.spans);

      expect(result.sites.length).toBe(c.sites.length);
      for (let i = 0; i < c.sites.length; i++) {
        const got = result.sites[i];
        const want = c.sites[i];
        expect(got.i).toBe(want.i);
        expect(got.window).toEqual(want.window);
        for (const [cls, wantClass] of Object.entries(want.classes) as any) {
          const gotClass = got.classes[cls];
          expect(gotClass).toBeDefined();
          expect(Math.abs(gotClass.llr_log_probs - wantClass.llr_log_probs)).toBeLessThanOrEqual(tol.llr);
          expect(Math.abs(gotClass.llr_inter1 - wantClass.llr_inter1)).toBeLessThanOrEqual(tol.llr);
          expect(Math.abs(gotClass.fused - wantClass.fused)).toBeLessThanOrEqual(tol.llr);
          expect(gotClass.alternative).toEqual(wantClass.alternative);
        }
        expect(got.flagged).toEqual(want.flagged);
      }

      expect(result.words.length).toBe(c.words.length);
      for (let i = 0; i < c.words.length; i++) {
        expect(Math.abs(result.words[i].fused - c.words[i].fused)).toBeLessThanOrEqual(tol.llr);
        expect(result.words[i].flagged).toEqual(c.words[i].flagged);
      }

      expect(result.madd.items.length).toBe(c.madd.items.length);
      for (let i = 0; i < c.madd.items.length; i++) {
        const got = result.madd.items[i];
        const want = c.madd.items[i];
        expect(Math.abs(got.ratio - want.ratio)).toBeLessThanOrEqual(tol.ratio);
        expect(got.count).toEqual(want.count);
        expect(got.flagged).toEqual(want.flagged);
      }

      expect(result.qalqalah.length).toBe(c.qalqalah.length);
      for (let i = 0; i < c.qalqalah.length; i++) {
        const got = result.qalqalah[i];
        const want = c.qalqalah[i];
        if (got.p_burst === null) expect(want.p_burst).toBeNull();
        else expect(Math.abs(got.p_burst - want.p_burst)).toBeLessThanOrEqual(tol.probability);
        expect(got.flagged).toEqual(want.flagged);
      }

      expect(result.gemination.length).toBe(c.gemination.length);
      for (let i = 0; i < c.gemination.length; i++) {
        const got = result.gemination[i];
        const want = c.gemination[i];
        if (got.p_held === null) expect(want.p_held).toBeNull();
        else expect(Math.abs(got.p_held - want.p_held)).toBeLessThanOrEqual(tol.probability);
        expect(got.flagged).toEqual(want.flagged);
      }

      expect(result.must_flag).toEqual(c.must_flag);
    }
  });
});
