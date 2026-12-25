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
        setMessage(onError);
      },
    );
  }, [service]);

  useEffect(() => {
    return service.subscribeTake(payload => {
      setScoring(true);
      setTimeout(() => {
        try {
          setReport(reportFromTake(payload, ayah));
        } catch (error) {
          setMessage(error instanceof Error ? error.message : String(error));
        } finally {
          setScoring(false);
        }
      }, 0);
    });
  }, [service, ayah]);

  const start = useCallback(async () => {
    setTake(emptyTake);
    setReport(null);
    setMessage(null);
    setStatus('listening');
    try {
      await service.startListening(ayah);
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
      await service.playSampleClip();
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [service]);

  return { status, take, message, report, scoring, start, stop, playSample };
}
