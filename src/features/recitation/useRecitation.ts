import { useCallback, useEffect, useState } from 'react';
import { reportFromTake } from '../../features/scoring/scoreFromTake';
import type { ScoringReportData } from '../../features/scoring/types';
import { nativeRecognitionService } from '../../services/recognition/nativeRecognitionService';
import type { RecognitionService } from '../../services/recognition/types';
import { emptyTake } from './mapDecodedToView';
import type { AyahRecord, HeardTake, RecitationStatus } from './types';
import { withTimeout } from './withTimeout';

/**
 * The native stop ladder (finish, then cancel) always answers within
 * STOP_FINISH_TIMEOUT_MS + STOP_EMIT_TIMEOUT_MS on the Kotlin side; this is the
 * last-resort guard that keeps the UI usable if it ever does not.
 */
const STOP_ACK_TIMEOUT_MS = 20_000;

/**
 * Generous on purpose: a first run may wait on the microphone permission
 * dialog, and a wedged session must not silently hang the Recite button.
 */
const START_ACK_TIMEOUT_MS = 30_000;

export function useRecitation(
  ayah: AyahRecord,
  service: RecognitionService = nativeRecognitionService,
) {
  const [status, setStatus] = useState<RecitationStatus>('idle');
  const [take, setTake] = useState<HeardTake>(emptyTake);
  const [message, setMessage] = useState<string | null>(null);
  const [report, setReport] = useState<ScoringReportData | null>(null);
  const [scoring, setScoring] = useState(false);

  useEffect(() => {
    service
      .prefetch()
      .catch(error =>
        setMessage(error instanceof Error ? error.message : String(error)),
      );
  }, [service]);

  useEffect(() => {
    return service.subscribe(
      onTake => {
        setTake(onTake);
        setStatus('listening');
      },
      onError => {
        setStatus('error');
        setScoring(false);
        setMessage(onError);
      },
    );
  }, [service]);

  useEffect(() => {
    return service.subscribeTake(payload => {
      // The take is over the moment this event arrives: hand the controls back
      // at once, then score with the loader visible while the UI stays live.
      setStatus('idle');
      setScoring(true);
      setMessage(null);
      reportFromTake(payload, ayah)
        .then(next => setReport(next))
        .catch(error =>
          setMessage(error instanceof Error ? error.message : String(error)),
        )
        .finally(() => setScoring(false));
    });
  }, [service, ayah]);

  const start = useCallback(async () => {
    setTake(emptyTake);
    setReport(null);
    setMessage(null);
    setStatus('listening');
    try {
      await withTimeout(
        service.startListening(ayah),
        START_ACK_TIMEOUT_MS,
        'Listening did not start in time.',
      );
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [service, ayah]);

  const stop = useCallback(async () => {
    try {
      await withTimeout(
        service.stopListening(),
        STOP_ACK_TIMEOUT_MS,
        'Stop did not answer in time.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setStatus('idle');
    }
  }, [service]);

  const playSample = useCallback(async () => {
    setTake(emptyTake);
    setReport(null);
    setMessage(null);
    setStatus('listening');
    try {
      await withTimeout(
        service.playSampleClip(),
        START_ACK_TIMEOUT_MS,
        'The sample clip did not start in time.',
      );
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [service]);

  return { status, take, message, report, scoring, start, stop, playSample };
}
