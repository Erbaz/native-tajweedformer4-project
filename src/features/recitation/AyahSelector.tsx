import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import type { AyahRecord } from './types';

type AyahSelectorProps = {
  ayahs: AyahRecord[];
  selected: AyahRecord;
  disabled?: boolean;
  onSelect: (ayah: AyahRecord) => void;
};

export function AyahSelector({
  ayahs,
  selected,
  disabled = false,
  onSelect,
}: AyahSelectorProps) {
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}>
      {ayahs.map(ayah => {
        const isSelected =
          ayah.surah === selected.surah && ayah.ayah === selected.ayah;
        return (
          <Pressable
            key={`${ayah.surah}:${ayah.ayah}`}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            disabled={disabled}
            onPress={() => onSelect(ayah)}
            style={[
              styles.chip,
              isSelected && styles.selectedChip,
              disabled && styles.disabled,
            ]}>
            <Text style={[styles.label, isSelected && styles.selectedLabel]}>
              {ayah.surah}:{ayah.ayah}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  chip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  selectedChip: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  disabled: {
    opacity: 0.5,
  },
  label: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '600',
  },
  selectedLabel: {
    color: colors.background,
  },
});
