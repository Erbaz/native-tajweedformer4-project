import { StyleSheet, View } from 'react-native';
import { ActionButton } from '../../components/ActionButton';
import { spacing } from '../../theme/spacing';
import type { RecitationStatus } from './types';

type RecitationControlsProps = {
  status: RecitationStatus;
  onStart: () => void;
  onStop: () => void;
  onPlaySample: () => void;
};

export function RecitationControls({
  status,
  onStart,
  onStop,
  onPlaySample,
}: RecitationControlsProps) {
  const isListening = status === 'listening';

  return (
    <View style={styles.row}>
      {isListening ? (
        <ActionButton label="Stop" onPress={onStop} variant="secondary" />
      ) : (
        <ActionButton label="Recite" onPress={onStart} />
      )}
      <ActionButton
        label="Play sample"
        onPress={onPlaySample}
        disabled={isListening}
        variant="secondary"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
});
