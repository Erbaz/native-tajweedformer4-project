import type { HeardTake } from '../../features/recitation/types';
import type { TakePayload } from '../../features/scoring/types';

export type AyahReference = {
  surah: number;
  ayah: number;
};

export type RecognitionListener = (take: HeardTake) => void;
export type RecognitionErrorListener = (message: string) => void;

/**
 * Boundary between the UI and the on-device TajweedFormer SDK.
 * The SDK owns microphone capture, audio buffering and end-on-silence handling.
 */
export type RecognitionService = {
  prefetch: () => Promise<void>;
  startListening: (ayah: AyahReference) => Promise<void>;
  stopListening: () => Promise<void>;
  playSampleClip: () => Promise<void>;
  subscribe: (
    onTake: RecognitionListener,
    onError: RecognitionErrorListener,
  ) => () => void;
  subscribeTake: (onComplete: (payload: TakePayload) => void) => () => void;
};
