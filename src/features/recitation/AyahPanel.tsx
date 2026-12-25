import { StyleSheet, Text } from 'react-native';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import type { AyahRecord } from './types';

type AyahPanelProps = {
  ayah: AyahRecord;
};

export function AyahPanel({ ayah }: AyahPanelProps) {
  return (
    <Text style={styles.reference}>
      Surah {ayah.surah}:{ayah.ayah} · {ayah.surahName}
    </Text>
  );
}

const styles = StyleSheet.create({
  reference: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    marginBottom: spacing.xs,
  },
});
