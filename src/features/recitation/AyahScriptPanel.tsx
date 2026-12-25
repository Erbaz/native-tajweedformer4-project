import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import { splitAyahWords } from './ayahWords';
import type { AyahRecord } from './types';

type AyahScriptPanelProps = {
  ayah: AyahRecord;
  /** Word currently reached by the live decoded tokens (position only, not a verdict). */
  activeWordIndex: number | null;
  /** Words with validated flags after the take. */
  flaggedWords?: number[];
};

/** Full-diacritic ayah text from app data (expected text, not SDK output). */
export function AyahScriptPanel({
  ayah,
  activeWordIndex,
  flaggedWords = [],
}: AyahScriptPanelProps) {
  const words = splitAyahWords(ayah.text);

  return (
    <>
      <View style={styles.words}>
        {words.map((word, index) => {
          const isActive = index === activeWordIndex;
          const isFlagged = flaggedWords.includes(index);
          return (
            <View
              key={`${index}-${word}`}
              style={[
                styles.word,
                isActive && styles.activeWord,
                isFlagged && styles.flaggedWord,
              ]}>
              <Text style={styles.text}>{word}</Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.note}>
        Expected ayah from src/data/ayahs.json — Uthmani text, not the model's
        transcription. Highlight follows what was heard so far.
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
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
  activeWord: {
    backgroundColor: colors.accentMuted,
    borderWidth: 1,
    borderColor: colors.accent,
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
