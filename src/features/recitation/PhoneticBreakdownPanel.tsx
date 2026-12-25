import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import type { HeardTake, HeardToken } from './types';

type PhoneticBreakdownPanelProps = {
  take: HeardTake;
};

function formatTiming(token: HeardToken): string {
  return `${token.firstMs}–${token.lastMs} ms`;
}

function formatConfidence(token: HeardToken): string {
  return `${Math.round(token.confidence * 100)}% display`;
}

export function PhoneticBreakdownPanel({ take }: PhoneticBreakdownPanelProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(value => !value)}
        style={styles.toggle}>
        <Text style={styles.toggleText}>
          {expanded ? '▾' : '▸'} Phonetic breakdown ({take.tokens.length})
        </Text>
      </Pressable>
      {expanded ? (
        take.tokens.length === 0 ? (
          <Text style={styles.placeholder}>
            No phonetic units heard yet. Start a take to see the decoded tokens.
          </Text>
        ) : (
          <View style={styles.rows}>
            {take.tokens.map((token, index) => (
              <View key={`${token.id}-${index}`} style={styles.row}>
                <Text style={styles.name}>{token.name}</Text>
                <Text style={styles.meta}>
                  {formatTiming(token)} · {formatConfidence(token)}
                </Text>
              </View>
            ))}
          </View>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    paddingVertical: spacing.xs,
  },
  toggleText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  rows: {
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  name: {
    color: colors.text,
    fontSize: 15,
  },
  meta: {
    color: colors.textMuted,
    fontSize: 12,
  },
  placeholder: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: spacing.sm,
  },
});
