import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { ScreenShell } from '../../components/ScreenShell';
import { Section } from '../../components/Section';
import { findAyah, getAllAyahs, getDefaultAyah } from '../../data/ayahRepository';
import { targetAyah } from '../../data/targetAyah';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import { splitAyahWords } from './ayahWords';
import { AyahPanel } from './AyahPanel';
import { AyahScriptPanel } from './AyahScriptPanel';
import { AyahSelector } from './AyahSelector';
import { PhoneticBreakdownPanel } from './PhoneticBreakdownPanel';
import { RecitationControls } from './RecitationControls';
import { ScoringReport } from './ScoringReport';
import { TranscriptionPanel } from './TranscriptionPanel';
import type { AyahRecord } from './types';
import { useRecitation } from './useRecitation';

export function RecitationScreen() {
  const [selectedAyah, setSelectedAyah] = useState<AyahRecord>(
    () => findAyah(targetAyah.surah, targetAyah.ayah) ?? getDefaultAyah(),
  );
  const { status, take, message, report, scoring, progress, start, stop, playSample } =
    useRecitation(selectedAyah);

  const wordCount = splitAyahWords(selectedAyah.text).length;
  const activeWordIndex =
    status === 'listening' && take.activeWordIndex >= 0
      ? Math.min(take.activeWordIndex, wordCount - 1)
      : null;
  const flaggedWords =
    report?.available && report
      ? report.rows.filter(row => row.notes.length > 0).map(row => row.wordIndex)
      : [];

  return (
    <ScreenShell>
      <Text style={styles.heading}>TajweedFormer4 Test</Text>
      <Text style={styles.subtitle}>
        What the model heard, with calibrated checks after the take.
      </Text>

      <Section title="Ayah">
        <AyahPanel ayah={selectedAyah} />
        <AyahSelector
          ayahs={getAllAyahs()}
          selected={selectedAyah}
          disabled={status === 'listening'}
          onSelect={setSelectedAyah}
        />
      </Section>

      <Section title="Raw transcription">
        <TranscriptionPanel take={take} />
      </Section>

      <Section title="Ayah text (expected)">
        <AyahScriptPanel
          ayah={selectedAyah}
          activeWordIndex={activeWordIndex}
          flaggedWords={flaggedWords}
        />
      </Section>

      <Section title="Phonetic breakdown">
        <PhoneticBreakdownPanel take={take} />
      </Section>

      <Section title="Scoring report">
        <ScoringReport report={report} scoring={scoring} status={status} progress={progress} />
      </Section>

      {message ? <Text style={styles.notice}>{message}</Text> : null}

      <RecitationControls
        status={status}
        onStart={start}
        onStop={stop}
        onPlaySample={playSample}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  heading: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 14,
    marginTop: spacing.xs,
  },
  notice: {
    color: colors.danger,
    fontSize: 13,
    lineHeight: 18,
  },
});
