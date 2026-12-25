import { emptyTake, mapDecodedToView } from '../src/features/recitation/mapDecodedToView';

test('maps an empty decoded chunk to the empty take', () => {
  expect(mapDecodedToView({ text: '' })).toEqual(emptyTake);
});

test('maps documented decoded fields to the view model', () => {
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
    settled: 1,
    isFinal: true,
  });

  expect(take.text).toBe('a b');
  expect(take.tokens).toHaveLength(1);
  expect(take.tokens[0].name).toBe('token-a');
  expect(take.settled).toBe(1);
  expect(take.isFinal).toBe(true);
});
