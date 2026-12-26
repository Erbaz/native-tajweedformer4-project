import { splitAyahWords } from '../src/features/recitation/ayahWords';

test('drops standalone pause marks but keeps in-word Uthmani signs', () => {
  expect(splitAyahWords('ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ ۚ تَأْخُذُهُۥ سِنَةٌۭ ۖ')).toEqual([
    'ٱللَّهُ',
    'لَآ',
    'إِلَٰهَ',
    'إِلَّا',
    'هُوَ',
    'تَأْخُذُهُۥ',
    'سِنَةٌۭ',
  ]);
});
