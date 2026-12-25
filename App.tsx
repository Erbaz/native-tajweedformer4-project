/**
 * @format
 */

import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RecitationScreen } from './src/features/recitation/RecitationScreen';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <RecitationScreen />
    </SafeAreaProvider>
  );
}
