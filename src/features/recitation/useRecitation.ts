import { useCallback, useEffect, useRef, useState } from 'react';
import { reportFromTake } from '../../features/scoring/scoreFromTake';
import type { ScoringReportData } from '../../features/scoring/types';
import { nativeRecognitionService } from '../../services/recognition/nativeRecognitionService';
import type {
  RecognitionService,
  ReferenceListener,
} from '../../services/recognition/types';
import { emptyTake } from './mapDecodedToView';
import { feedChunk, initialTrackerState } from './wordTracker';
import type { RenderedTrack, TrackerState } from './wordTracker';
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
  const [progress, setProgress] = useState<string | null>(null);
  const [tracks, setTracks] = useState<RenderedTrack[]>([]);

  // Tracker state lives in a ref: it's a pure reducer fed by chunks, no React
  // render dependency needed on every word.
  const trackerRef = useRef<TrackerState>(initialTrackerState());
  // Expected word units from model.reference (set once at take start).
  const expectedRef = useRef<{ index: number; ids: number[] }[] | null>(null);

  useEffect(() => {
    service
      .prefetch()
      .catch(error =>
        setMessage(error instanceof Error ? error.message : String(error)),
      );
  }, [service]);

  const handleReference: ReferenceListener = useCallback(
    reference => {
      expectedRef.current = reference.words.map(w => ({
        index: w.index,
        ids: w.units,
      }));
    },
    [],
  );

  useEffect(() => {
    return service.subscribe(
      onTake => {
        setTake(onTake);
        setStatus('listening');

        // Feed the chunk's settled heard words to the tracker; the final chunk
        // ends live tracking so the post-take flagged rendering takes over.
        if (onTake.isFinal) {
          trackerRef.current = initialTrackerState();
          expectedRef.current = null;
          setTracks([]);
          return;
        }
        const result = feedChunk(
          trackerRef.current,
          onTake.units,
          onTake.settledUnits,
          expectedRef.current,
        );
        trackerRef.current = result.state;
        setTracks(result.tracks);
      },
      handleReference,
      onError => {
        trackerRef.current = initialTrackerState();
        expectedRef.current = null;
        setTracks([]);
        setStatus('error');
        setScoring(false);
        setMessage(onError);
      },
    );
  }, [service, handleReference]);

  useEffect(() => {
    return service.subscribeTake(payload => {
      // The take is over the moment this event arrives: hand the controls back
      // at once, then score with the loader visible while the UI stays live.
      trackerRef.current = initialTrackerState();
      expectedRef.current = null;
      setTracks([]);
      setStatus('idle');
      setScoring(true);
      setProgress(null);
      setMessage(null);
      reportFromTake(payload, ayah, p =>
        setProgress(`${p.phase === 'sites' ? 'site' : 'word'} ${p.done}/${p.total}`),
      )
        .then(next => setReport(next))
        .catch(error =>
          setMessage(error instanceof Error ? error.message : String(error)),
        )
        .finally(() => {
          setScoring(false);
          setProgress(null);
        });
    });
  }, [service, ayah]);

  const start = useCallback(async () => {
    // Reset the tracker for a new take.
    trackerRef.current = initialTrackerState();
    expectedRef.current = null;
    setTracks([]);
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
    trackerRef.current = initialTrackerState();
    expectedRef.current = null;
    setTracks([]);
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

  return { status, take, message, report, scoring, tracks, progress, start, stop, playSample };
}
