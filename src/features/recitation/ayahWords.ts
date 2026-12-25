/** Split Uthmani ayah text into display words, dropping standalone pause marks (ۖ–۩). */
export function splitAyahWords(text: string): string[] {
  return text
    .replace(/[\u06D6-\u06ED]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}
