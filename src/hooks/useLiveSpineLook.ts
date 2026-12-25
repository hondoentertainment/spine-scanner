import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { extractIsbnCandidates } from '../utils/ocr.ts';
import { isValidIsbn } from '../utils/isbnValidation.ts';
import {
  applyLiveRecognition,
  isReadyToAutoAdd,
  LiveAddGuard,
  pickNextLiveOcrTrack,
  readLiveRecognition,
  recognitionKey,
} from '../shelf/liveAutoAdd.ts';
import { LiveSessionSkip } from '../shelf/liveSession.ts';
import {
  cropVideoSpineToDataUrl,
  detectLiveSpineRegions,
  LIVE_DETECT_INTERVAL_MS,
  LIVE_OCR_INTERVAL_MS,
  readVideoAnalysisFrame,
  scaleRegionsToSource,
  updateLiveTracks,
  type LiveSpineTrack,
} from '../shelf/liveSpineLook.ts';
import type { OcrResult } from './useOcrEngine.ts';

export interface LiveAutoAddCandidate {
  trackId: string;
  title: string;
  author: string;
  isbn: string;
  confidence: number;
  previewUrl: string;
  recognitionKey: string;
}

interface UseLiveSpineLookOptions {
  enabled: boolean;
  cameraReady: boolean;
  cameraError: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  paused?: boolean;
  runOcr: (
    processedImage: string,
    label: string,
    extractIsbnCandidates: (text: string) => string[],
    isValidIsbn: (isbn: string) => boolean,
    options?: { psm?: string },
  ) => Promise<OcrResult>;
  onAutoAdd?: (candidate: LiveAutoAddCandidate) => Promise<'added' | 'duplicate' | 'skipped'>;
}

export function useLiveSpineLook({
  enabled,
  cameraReady,
  cameraError,
  videoRef,
  paused = false,
  runOcr,
  onAutoAdd,
}: UseLiveSpineLookOptions): {
  tracks: LiveSpineTrack[];
  sourceSize: { width: number; height: number } | null;
  skipLiveTrack: (track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>) => void;
  markLiveTrackAdded: (trackId: string, bookId: string) => void;
} {
  const [tracks, setTracks] = useState<LiveSpineTrack[]>([]);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const tracksRef = useRef<LiveSpineTrack[]>([]);
  const nextTrackNumber = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const guardRef = useRef(new LiveAddGuard());
  const skipRef = useRef(new LiveSessionSkip());
  const ocrBusyRef = useRef(false);
  const addBusyRef = useRef(false);
  const onAutoAddRef = useRef(onAutoAdd);
  const runOcrRef = useRef(runOcr);
  const pausedRef = useRef(paused);

  useEffect(() => { onAutoAddRef.current = onAutoAdd; }, [onAutoAdd]);
  useEffect(() => { runOcrRef.current = runOcr; }, [runOcr]);
  useEffect(() => { pausedRef.current = paused; }, [paused]);

  const publish = useCallback((next: LiveSpineTrack[]) => {
    const flagged = skipRef.current.apply(next);
    tracksRef.current = flagged;
    setTracks(flagged);
  }, []);

  const skipLiveTrack = useCallback((
    track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>,
  ) => {
    const current = tracksRef.current.find((entry) => entry.trackId === track.trackId);
    skipRef.current.skip(current ?? track);
    publish(tracksRef.current.map((entry) => (
      entry.trackId === track.trackId || skipRef.current.has(entry)
        ? { ...entry, added: false, skippedSession: true, addedBookId: '' }
        : entry
    )));
  }, [publish]);

  const markLiveTrackAdded = useCallback((trackId: string, bookId: string) => {
    const track = tracksRef.current.find((entry) => entry.trackId === trackId);
    if (track) skipRef.current.release(track);
    publish(tracksRef.current.map((entry) => (
      entry.trackId === trackId
        ? { ...entry, added: true, skippedSession: false, skippedDuplicate: false, addedBookId: bookId }
        : entry
    )));
  }, [publish]);

  useEffect(() => {
    const stopLook = () => {
      tracksRef.current = [];
      setTracks([]);
      setSourceSize(null);
      guardRef.current.clear();
      skipRef.current.clear();
      ocrBusyRef.current = false;
      addBusyRef.current = false;
    };

    if (!enabled || !cameraReady || cameraError) {
      stopLook();
      return;
    }

    let cancelled = false;
    const canvas = canvasRef.current ?? document.createElement('canvas');
    canvasRef.current = canvas;

    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const detectTick = () => {
      if (cancelled || hidden() || pausedRef.current) return;
      const video = videoRef.current;
      if (!video) return;
      const frame = readVideoAnalysisFrame(video, canvas);
      if (!frame) return;
      const detected = detectLiveSpineRegions(frame.image);
      const regions = scaleRegionsToSource(
        detected,
        frame.image,
        { width: frame.sourceWidth, height: frame.sourceHeight },
      );
      const next = updateLiveTracks(tracksRef.current, regions, nextTrackNumber);
      guardRef.current.retain(next.map((track) => track.recognitionKey).filter(Boolean));
      setSourceSize({ width: frame.sourceWidth, height: frame.sourceHeight });
      publish(next);
    };

    const ocrTick = async () => {
      if (cancelled || hidden() || pausedRef.current || ocrBusyRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const candidate = pickNextLiveOcrTrack(tracksRef.current);
      if (!candidate) return;
      const crop = cropVideoSpineToDataUrl(video, candidate.box);
      if (!crop) return;
      ocrBusyRef.current = true;
      try {
        const ocr = await runOcrRef.current(
          crop,
          `live-${candidate.trackId}`,
          extractIsbnCandidates,
          isValidIsbn,
          { psm: '6' },
        );
        if (cancelled || hidden()) return;
        const recognition = readLiveRecognition(ocr.text ?? '', ocr.confidence);
        const attemptedAt = Date.now();
        const updated = tracksRef.current.map((track) => (
          track.trackId === candidate.trackId
            ? { ...applyLiveRecognition(track, recognition), lastOcrAt: attemptedAt, previewUrl: crop }
            : track
        ));
        publish(updated);

        const ready = updated.find((track) => track.trackId === candidate.trackId);
        if (!ready || !isReadyToAutoAdd(ready) || addBusyRef.current) return;
        if (skipRef.current.has(ready)) return;
        const key = recognitionKey(ready);
        if (!key || guardRef.current.has(key)) {
          publish(updated.map((track) => (
            track.trackId === ready.trackId ? { ...track, skippedDuplicate: true } : track
          )));
          return;
        }
        const add = onAutoAddRef.current;
        if (!add) return;
        addBusyRef.current = true;
        try {
          const outcome = await add({
            trackId: ready.trackId,
            title: ready.title,
            author: ready.author,
            isbn: ready.isbn,
            confidence: ready.readConfidence,
            previewUrl: crop,
            recognitionKey: ready.recognitionKey,
          });
          if (cancelled) return;
          guardRef.current.mark(key);
          publish(tracksRef.current.map((track) => (
            track.trackId === ready.trackId
              ? {
                  ...track,
                  added: outcome === 'added',
                  skippedDuplicate: outcome !== 'added',
                }
              : track
          )));
        } finally {
          addBusyRef.current = false;
        }
      } catch {
        /* Keep outlining even if one live read fails. */
      } finally {
        ocrBusyRef.current = false;
      }
    };

    detectTick();
    const detectTimer = window.setInterval(detectTick, LIVE_DETECT_INTERVAL_MS);
    const ocrTimer = window.setInterval(() => { void ocrTick(); }, LIVE_OCR_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        ocrBusyRef.current = false;
      } else if (!cancelled) {
        detectTick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(detectTimer);
      window.clearInterval(ocrTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      stopLook();
    };
  }, [cameraError, cameraReady, enabled, publish, videoRef]);

  return { tracks, sourceSize, skipLiveTrack, markLiveTrackAdded };
}
