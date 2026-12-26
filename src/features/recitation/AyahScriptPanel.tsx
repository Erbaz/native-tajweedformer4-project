import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import { splitAyahWords } from './ayahWords';
import type { AyahRecord } from './types';
import type { RenderedTrack } from './wordTracker';

type AyahScriptPanelProps = {
  ayah: AyahRecord;
  /** Live highlight tracks: each highlights its whole traversed word sequence. */
  tracks: RenderedTrack[];
  /** Words with validated flags after the take. */
  flaggedWords?: number[];
};

/** Highlight colors per track slot (index = slot); extra tracks reuse the palette. */
const TRACK_BG = [colors.accentMuted, '#5B3A8E', '#8E5B3A', '#2E6B5E', '#7A3A5C'];
const TRACK_BORDER = [colors.accent, '#9C6ADE', '#D4A574', '#5CC4A8', '#D47DA8'];

/** Full-diacritic ayah text from app data (expected text, not SDK output). */
export function AyahScriptPanel({
  ayah,
  tracks,
  flaggedWords = [],
}: AyahScriptPanelProps) {
  const words = splitAyahWords(ayah.text);

  // Map expected-word index -> slot, with earlier tracks taking precedence on
  // overlapping words so a refocused prior track keeps its primary color.
  const slotByIndex = new Map<number, number>();
  tracks.forEach(({ words: sequence, slot }) => {
    for (const index of sequence) {
      if (!slotByIndex.has(index)) slotByIndex.set(index, slot);
    }
  });

  return (
    <>
      <View style={styles.words}>
        {words.map((word, index) => {
          const slot = slotByIndex.get(index);
          const isActive = slot !== undefined;
          const isFlagged = flaggedWords.includes(index);
          const styleSlot = (slot ?? 0) % TRACK_ACTIVE.length;
          return (
            <View
              key={`${index}-${word}`}
              style={[
                styles.word,
                isActive && TRACK_ACTIVE[styleSlot],
                isFlagged && styles.flaggedWord,
              ]}>
              <Text style={styles.text}>{word}</Text>
            </View>
          );
        })}
      </View>
      {tracks.length > 1 ? (
        <Text style={styles.note}>
          {tracks.length} live highlight tracks — the reciter may have jumped
          back or skipped ahead.
        </Text>
      ) : null}
      <Text style={styles.note}>
        Expected ayah from src/data/ayahs.json — Uthmani text, not the model's
        transcription. Highlight follows what was heard so far.
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  active0: {
    backgroundColor: TRACK_BG[0],
    borderWidth: 1,
    borderColor: TRACK_BORDER[0],
  },
  active1: {
    backgroundColor: TRACK_BG[1],
    borderWidth: 1,
    borderColor: TRACK_BORDER[1],
  },
  active2: {
    backgroundColor: TRACK_BG[2],
    borderWidth: 1,
    borderColor: TRACK_BORDER[2],
  },
  active3: {
    backgroundColor: TRACK_BG[3],
    borderWidth: 1,
    borderColor: TRACK_BORDER[3],
  },
  active4: {
    backgroundColor: TRACK_BG[4],
    borderWidth: 1,
    borderColor: TRACK_BORDER[4],
  },
  words: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  word: {
    borderRadius: 6,
    paddingHorizontal: spacing.xs,
    backgroundColor: colors.surfaceMuted,
  },
  flaggedWord: {
    borderBottomWidth: 2,
    borderBottomColor: colors.danger,
  },
  text: {
    color: colors.text,
    fontSize: 26,
    lineHeight: 44,
    writingDirection: 'rtl',
  },
  note: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.sm,
  },
});

/** Prebuilt per-slot highlight styles (index = slot), avoiding inline styles. */
const TRACK_ACTIVE = [
  styles.active0,
  styles.active1,
  styles.active2,
  styles.active3,
  styles.active4,
];
