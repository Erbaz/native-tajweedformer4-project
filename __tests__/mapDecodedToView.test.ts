import { emptyTake, mapDecodedToView } from '../src/features/recitation/mapDecodedToView';

test('maps an empty decoded chunk to the empty take', () => {
  expect(mapDecodedToView({ text: '' })).toEqual(emptyTake);
});

test('maps documented decoded fields and non-bar units to the view model', () => {
  const take = mapDecodedToView({
    text: 'a b',
    tokens: [
      {
        id: 1,
        name: 'token-a',
        firstMs: 0,
        peakMs: 40,
        lastMs: 80,
        confidence: 0.9,
      },
    ],
    units: [2, 31, 24, 34],
    settledUnits: 2,
    settled: 3,
    isFinal: false,
  });

  expect(take.text).toBe('a b');
  expect(take.tokens).toHaveLength(1);
  expect(take.tokens[0].name).toBe('token-a');
  expect(take.units).toEqual([2, 31, 24, 34]);
  expect(take.settledUnits).toBe(2);
  expect(take.settled).toBe(3);
  expect(take.isFinal).toBe(false);
});
