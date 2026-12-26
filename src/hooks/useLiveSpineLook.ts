import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { extractIsbnCandidates } from '../utils/ocr.ts';
import { isValidIsbn } from '../utils/isbnValidation.ts';
import {
  applyLiveOcrResult,
  hasExhaustedLiveRead,
  retryVisibleLiveReads,
  recordLiveOcrAttempt,
  isReadyToAutoAdd,
  isReviewableLiveRead,
  nextLiveOrientation,
  type LiveReviewCandidate,
  LiveAddGuard,
  pickNextLiveOcrTrack,
  readLiveRecognition,
  recognitionKey,
  shouldEnhanceLiveOcr,
} from '../shelf/liveAutoAdd.ts';
import {
  boxIoU,
  cropVideoSpineToDataUrl,
  detectLiveSpineRegions,
  LIVE_DETECT_INTERVAL_MS,
  LIVE_OCR_INTERVAL_MS,
  readVideoAnalysisFrame,
  scaleRegionsToSource,
  sameLiveAppearance,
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
}

interface UseLiveSpineLookOptions {
  enabled: boolean;
  cameraReady: boolean;
  cameraError: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  paused?: boolean;
  /** View-relative row focus, null reads all visible rows. */
  focusedRow?: number | null;
  runOcr: (
    processedImage: string,
    label: string,
    extractIsbnCandidates: (text: string) => string[],
    isValidIsbn: (isbn: string) => boolean,
    options?: { psm?: string; skipCache?: boolean; fast?: boolean },
  ) => Promise<OcrResult>;
  onReviewCandidate?: (candidate: LiveReviewCandidate) => void;
  onAutoAdd?: (candidate: LiveAutoAddCandidate) => Promise<'added' | 'duplicate' | 'skipped'>;
}

export function useLiveSpineLook({
  enabled,
  cameraReady,
  cameraError,
  videoRef,
  paused = false,
  focusedRow = null,
  runOcr,
  onAutoAdd,
  onReviewCandidate,
}: UseLiveSpineLookOptions): {
  tracks: LiveSpineTrack[];
  sourceSize: { width: number; height: number } | null;
  retryUnresolved: () => void;
} {
  const autoAddEnabled = Boolean(onAutoAdd);
  const [tracks, setTracks] = useState<LiveSpineTrack[]>([]);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const tracksRef = useRef<LiveSpineTrack[]>([]);
  const nextTrackNumber = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const guardRef = useRef(new LiveAddGuard());
  const onAutoAddRef = useRef(onAutoAdd);
  const onReviewRef = useRef(onReviewCandidate);
  const runOcrRef = useRef(runOcr);
  const pausedRef = useRef(paused);
  const focusedRowRef = useRef(focusedRow);
  const retryUnresolved = useCallback(() => {
    const next = retryVisibleLiveReads(tracksRef.current, focusedRowRef.current);
    tracksRef.current = next;
    setTracks(next);
  }, []);

  useEffect(() => { onAutoAddRef.current = onAutoAdd; }, [onAutoAdd]);
  useEffect(() => { onReviewRef.current = onReviewCandidate; }, [onReviewCandidate]);
  useEffect(() => { runOcrRef.current = runOcr; }, [runOcr]);
  useEffect(() => { pausedRef.current = paused; }, [paused]);
  useEffect(() => { focusedRowRef.current = focusedRow; }, [focusedRow]);

  useEffect(() => {
    const stopLook = () => {
      tracksRef.current = [];
      setTracks([]);
      setSourceSize(null);
      guardRef.current.clear();
    };

    if (!enabled || !cameraReady || cameraError) {
      stopLook();
      return;
    }

    let cancelled = false;
    let ocrBusy = false;
    let addBusy = false;
    let sourceResolution = '';
    const canvas = canvasRef.current ?? document.createElement('canvas');
    canvasRef.current = canvas;

    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const publish = (next: LiveSpineTrack[]) => {
      tracksRef.current = next;
      setTracks(next);
    };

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
      const resolution = `${frame.sourceWidth}x${frame.sourceHeight}`;
      const next = updateLiveTracks(sourceResolution && sourceResolution !== resolution ? [] : tracksRef.current, regions, nextTrackNumber);
      sourceResolution = resolution;
      guardRef.current.retain(next.map((track) => track.recognitionKey).filter(Boolean));
      setSourceSize({ width: frame.sourceWidth, height: frame.sourceHeight });
      publish(next);
    };

    const ocrTick = async () => {
      if (cancelled || hidden() || pausedRef.current || ocrBusy) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const candidate = pickNextLiveOcrTrack(tracksRef.current, autoAddEnabled, focusedRowRef.current);
      if (!candidate) return;
      const orientation = nextLiveOrientation(candidate);
      const focusAtCapture = focusedRowRef.current;
      const capturedBox = candidate.observedBox ?? candidate.box;
      // Charge the attempt before capturing/awaiting OCR. A moved, missed,
      // failed or uncroppable track must yield to other eligible spines.
      const attemptedAt = Date.now();
      publish(tracksRef.current.map((track) => track.trackId === candidate.trackId
        ? recordLiveOcrAttempt(track, attemptedAt) : track));
      const crop = cropVideoSpineToDataUrl(video, capturedBox, orientation);
      if (!crop) return;
      ocrBusy = true;
      try {
        // One OCR call per tick, with a raw fallback if enhancement is unsupported.
        // Keep the original crop for review and never change the captured box.
        const ocrCrop = shouldEnhanceLiveOcr(candidate)
          ? cropVideoSpineToDataUrl(video, capturedBox, orientation, true) || crop
          : crop;
        const ocr = await runOcrRef.current(
          ocrCrop,
          `live-${candidate.trackId}`,
          extractIsbnCandidates,
          isValidIsbn,
          { psm: '6', skipCache: true, fast: true },
        );
        if (cancelled || hidden() || pausedRef.current || focusedRowRef.current !== focusAtCapture) return;
        const present = tracksRef.current.find((track) => track.trackId === candidate.trackId);
        if (!present || present.misses > 0 || boxIoU(capturedBox, present.observedBox ?? present.box) < 0.5
          || !sameLiveAppearance(candidate.appearance, present.appearance)) return;
        const recognition = readLiveRecognition(ocr.text ?? '', ocr.confidence);
        const updated = tracksRef.current.map((track) => (
          track.trackId === candidate.trackId
            ? applyLiveOcrResult(track, recognition, orientation)
            : track
        ));
        publish(updated);

        const ready = updated.find((track) => track.trackId === candidate.trackId);
        if (!ready) return;
        if (isReviewableLiveRead(ready) && recognitionKey(recognition) === ready.recognitionKey) {
          onReviewRef.current?.({ trackId: ready.trackId, title: ready.title, author: ready.author, isbn: ready.isbn,
            confidence: ready.readConfidence, stableReads: ready.stableReads, previewUrl: crop, rawText: ocr.text ?? '', clipped: ready.clipped });
        } else if (!isReviewableLiveRead(ready) && hasExhaustedLiveRead(ready)) {
          onReviewRef.current?.({ trackId: ready.trackId, title: 'Unknown Title', author: 'Unknown Author', isbn: '',
            confidence: 0, stableReads: 0, previewUrl: crop, rawText: ocr.text ?? '', unreadable: true, clipped: ready.clipped });
        }
        if (!isReadyToAutoAdd(ready) || recognitionKey(recognition) !== ready.recognitionKey || addBusy || pausedRef.current) return;
        const key = recognitionKey(ready);
        if (!key || guardRef.current.has(key)) {
          publish(updated.map((track) => (
            track.trackId === ready.trackId ? { ...track, skippedDuplicate: true } : track
          )));
          return;
        }
        const add = autoAddEnabled ? onAutoAddRef.current : undefined;
        if (!add) return;
        addBusy = true;
        try {
          const outcome = await add({
            trackId: ready.trackId,
            title: ready.title,
            author: ready.author,
            isbn: ready.isbn,
            confidence: ready.readConfidence,
            previewUrl: crop,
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
          addBusy = false;
        }
      } catch {
        /* Keep outlining even if one live read fails. */
      } finally {
        ocrBusy = false;
      }
    };

    detectTick();
    const detectTimer = window.setInterval(detectTick, LIVE_DETECT_INTERVAL_MS);
    const ocrTimer = window.setInterval(() => { void ocrTick(); }, LIVE_OCR_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState !== 'hidden' && !cancelled) {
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
  }, [cameraError, cameraReady, enabled, videoRef, autoAddEnabled]);

  return { tracks, sourceSize, retryUnresolved };
}
