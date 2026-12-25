import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import type { ScoringReportData } from '../scoring/types';
import type { RecitationStatus } from './types';

type ScoringReportProps = {
  report: ScoringReportData | null;
  scoring: boolean;
  status: RecitationStatus;
  progress: string | null;
};

export function ScoringReport({ report, scoring, status, progress }: ScoringReportProps) {
  if (status === 'listening') {
    return <Text style={styles.empty}>Report appears after the take.</Text>;
  }
  if (scoring) {
    return (
      <Text style={styles.empty}>
        {`Checking the take with the calibrated engine…${progress ? `\n${progress}` : ''}`}
      </Text>
    );
  }
  if (!report) {
    return <Text style={styles.empty}>No take scored yet.</Text>;
  }
  if (!report.available) {
    return (
      <Text style={styles.empty}>
        No calibration or reference on this build — showing what was heard only.
      </Text>
    );
  }

  return (
    <>
      <View style={styles.header}>
        <Text style={styles.arabicHeader}>Word</Text>
        <Text style={styles.notesHeader}>Validated checks ({report.preset})</Text>
      </View>
      {report.rows.map(row => (
        <View key={row.wordIndex} style={styles.row}>
          <Text style={styles.arabic}>{row.arabicWord}</Text>
          <Text style={[styles.notes, row.notes.length > 0 && styles.flagged]}>
            {row.notes.length > 0 ? row.notes.join('\n') : '—'}
          </Text>
        </View>
      ))}
      {report.rows.every(row => row.notes.length === 0) ? (
        <Text style={styles.disclaimer}>
          No validated checks flagged for this take under the strict preset.
        </Text>
      ) : null}
      {report.partial ? (
        <Text style={styles.disclaimer}>
          Reference pack unavailable: madd, qalqalah and shadda checks are
          omitted; showing site and word checks only.
        </Text>
      ) : null}
      <Text style={styles.disclaimer}>
        Automatic tajweed feedback can be wrong. It does not replace a qualified
        teacher.
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  arabicHeader: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    writingDirection: 'rtl',
  },
  notesHeader: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  arabic: {
    color: colors.text,
    fontSize: 20,
    writingDirection: 'rtl',
    flexShrink: 1,
  },
  notes: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    flex: 2,
    textAlign: 'right',
  },
  flagged: {
    color: colors.danger,
  },
  empty: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
  },
  disclaimer: {
    color: colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: spacing.sm,
  },
});
