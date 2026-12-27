import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import {
  mapDecodedToView,
  type DecodedChunk,
} from '../../features/recitation/mapDecodedToView';
import type { TakePayload } from '../../features/scoring/types';
import type { RecognitionService } from './types';

type TajweedRecognitionNative = {
  prefetch: () => Promise<void>;
  startListening: (surah: number, ayah: number) => Promise<void>;
  stopListening: () => Promise<void>;
  playSampleClip: () => Promise<void>;
  diagnose: () => Promise<string>;
};

function getNativeModule(): TajweedRecognitionNative {
  const module =
    Platform.OS === 'android' ? NativeModules.TajweedRecognition : undefined;
  if (!module) {
    throw new Error('TajweedRecognition native module is not available.');
  }
  return module as TajweedRecognitionNative;
}

export const nativeRecognitionService: RecognitionService = {
  prefetch: () => getNativeModule().prefetch(),
  startListening: ({ surah, ayah }) =>
    getNativeModule().startListening(surah, ayah),
  stopListening: () => getNativeModule().stopListening(),
  playSampleClip: () => getNativeModule().playSampleClip(),
  subscribe: (onTake, onError) => {
    if (Platform.OS !== 'android' || !NativeModules.TajweedRecognition) {
      return () => {};
    }
    const emitter = new NativeEventEmitter(NativeModules.TajweedRecognition);
    const chunkSubscription = emitter.addListener('TajweedChunk', payload => {
      console.log(
        'TajweedChunk event received at',
        new Date().toISOString(),
        payload,
      );
      onTake(mapDecodedToView(payload as DecodedChunk));
    });
    const errorSubscription = emitter.addListener('TajweedError', payload => {
      const event = payload as { message?: string };
      onError(event.message ?? 'Recognition failed.');
    });
    return () => {
      chunkSubscription.remove();
      errorSubscription.remove();
    };
  },
  subscribeTake: onComplete => {
    if (Platform.OS !== 'android' || !NativeModules.TajweedRecognition) {
      return () => {};
    }
    const emitter = new NativeEventEmitter(NativeModules.TajweedRecognition);
    const subscription = emitter.addListener('TajweedTake', payload => {
      onComplete(payload as TakePayload);
    });
    return () => subscription.remove();
  },
};
