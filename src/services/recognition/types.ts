import type { HeardTake } from '../../features/recitation/types';
import type { TakePayload } from '../../features/scoring/types';
import type { ReferenceEvent } from './nativeRecognitionService';

export type AyahReference = {
  surah: number;
  ayah: number;
};

export type RecognitionListener = (take: HeardTake) => void;
export type ReferenceListener = (reference: ReferenceEvent) => void;
export type RecognitionErrorListener = (message: string) => void;

/**
 * Boundary between the UI and the on-device TajweedFormer SDK.
 * The SDK owns microphone capture and audio buffering; the app ends a take
 * explicitly with Stop once the reciter confirms they are finished.
 */
export type RecognitionService = {
  prefetch: () => Promise<void>;
  startListening: (ayah: AyahReference) => Promise<void>;
  stopListening: () => Promise<void>;
  playSampleClip: () => Promise<void>;
  subscribe: (
    onTake: RecognitionListener,
    onReference: ReferenceListener,
    onError: RecognitionErrorListener,
  ) => () => void;
  subscribeTake: (onComplete: (payload: TakePayload) => void) => () => void;
};
