/** Standalone Uthmani pause/sajdah marks that are not spoken words. */
const STANDALONE_MARK = /^[\u06D6-\u06DE\u06E9]+$/;

/** Split Uthmani ayah text into display words, dropping standalone pause marks
 * while preserving in-word Uthmani signs (ۥ، ۭ، ۢ، …) intact. */
export function splitAyahWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(word => !STANDALONE_MARK.test(word));
}
