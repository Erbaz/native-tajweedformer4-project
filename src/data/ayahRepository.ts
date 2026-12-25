import type { AyahRecord } from '../features/recitation/types';
import ayahsData from './ayahs.json';

const ayahs = ayahsData as AyahRecord[];

export function getAllAyahs(): AyahRecord[] {
  return ayahs;
}

export function findAyah(surah: number, ayah: number): AyahRecord | null {
  return ayahs.find(item => item.surah === surah && item.ayah === ayah) ?? null;
}

export function getDefaultAyah(): AyahRecord {
  return ayahs[0];
}
