import { findAyah, getAllAyahs, getDefaultAyah } from '../src/data/ayahRepository';

test('loads the ten sample ayahs from data', () => {
  expect(getAllAyahs()).toHaveLength(10);
  expect(getDefaultAyah().surah).toBeGreaterThan(0);
});

test('finds an ayah with full diacritic text', () => {
  const ayah = findAyah(2, 255);
  expect(ayah).not.toBeNull();
  expect(ayah?.text.length).toBeGreaterThan(100);
});

test('returns null for an ayah outside the sample', () => {
  expect(findAyah(999, 1)).toBeNull();
});
