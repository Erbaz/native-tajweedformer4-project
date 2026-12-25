import { StyleSheet, Text } from 'react-native';
import { colors } from '../../theme/colors';
import type { HeardTake } from './types';

type TranscriptionPanelProps = {
  take: HeardTake;
};

export function TranscriptionPanel({ take }: TranscriptionPanelProps) {
  return (
    <Text style={[styles.text, take.text.length === 0 && styles.placeholder]}>
      {take.text.length > 0
        ? take.text
        : 'Nothing heard yet. Start a take to see the raw transcription.'}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: {
    color: colors.text,
    fontSize: 18,
    lineHeight: 28,
  },
  placeholder: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
  },
});
