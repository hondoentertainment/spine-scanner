import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { extractIsbnCandidates } from '../utils/ocr.ts';
import { isValidIsbn } from '../utils/isbnValidation.ts';
import {
  applyLiveOcrResult,
  hasExhaustedLiveRead,
  retryVisibleLiveReads,
  resolveLiveRowFocus,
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
  focusedTrackAnchors,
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
  focusedTrackIds?: readonly string[];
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
  focusedTrackIds,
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
  const focusedTrackIdsRef = useRef(focusedTrackIds);
  const resolutionRef = useRef('');
  const suspendedRef = useRef<{ resolution: string; anchors: LiveSpineTrack[] } | null>(null);
  const captureEpochRef = useRef(0);
  const reportedUnreadableRef = useRef(new Set<string>());
  const suspendTracks = useCallback(() => {
    // A stopped camera can pass through several disabled states before the
    // next frame. Snapshot once, then consume the anchors on restart.
    if (tracksRef.current.length && focusedRowRef.current !== null) {
      suspendedRef.current = {
        resolution: resolutionRef.current,
        anchors: focusedTrackAnchors(tracksRef.current, focusedTrackIdsRef.current),
      };
    }
    tracksRef.current = [];
    resolutionRef.current = '';
    setTracks([]);
    setSourceSize(null);
  }, []);
  const retryUnresolved = useCallback(() => {
    captureEpochRef.current += 1;
    const next = retryVisibleLiveReads(tracksRef.current, resolveLiveRowFocus(tracksRef.current, focusedRowRef.current, focusedTrackIdsRef.current));
    for (const track of next) { if (!track.ocrAttempts) reportedUnreadableRef.current.delete(track.trackId); }
    tracksRef.current = next;
    setTracks(next);
  }, []);

  useEffect(() => { onAutoAddRef.current = onAutoAdd; }, [onAutoAdd]);
  useEffect(() => { onReviewRef.current = onReviewCandidate; }, [onReviewCandidate]);
  useEffect(() => { runOcrRef.current = runOcr; }, [runOcr]);
  useEffect(() => {
    if (pausedRef.current !== paused) {
      captureEpochRef.current += 1;
      // A pause allows physical movement. Do not transfer corroboration
      // to an unverified frame when the camera resumes.
      if (!paused) suspendTracks();
    }
    pausedRef.current = paused;
  }, [paused, suspendTracks]);
  useEffect(() => {
    focusedRowRef.current = focusedRow;
    focusedTrackIdsRef.current = focusedTrackIds;
    if (focusedRow === null) suspendedRef.current = null;
    captureEpochRef.current += 1;
  }, [focusedRow, focusedTrackIds]);

  useEffect(() => {
    const stopLook = () => {
      suspendTracks();
      guardRef.current.clear();
      reportedUnreadableRef.current.clear();
      captureEpochRef.current += 1;
    };

    if (!enabled || !cameraReady || cameraError) {
      stopLook();
      return;
    }

    let cancelled = false;
    let ocrBusy = false;
    let addBusy = false;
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
      const suspended = suspendedRef.current;
      suspendedRef.current = null;
      const previous = suspended?.resolution === resolution
        ? suspended.anchors.filter(track => focusedTrackIdsRef.current?.includes(track.trackId))
        : resolutionRef.current === resolution ? tracksRef.current : [];
      const next = updateLiveTracks(previous, regions, nextTrackNumber);
      if (resolutionRef.current !== resolution) setSourceSize({ width: frame.sourceWidth, height: frame.sourceHeight });
      resolutionRef.current = resolution;
      const ids = new Set(next.map(track => track.trackId));
      for (const id of reportedUnreadableRef.current) if (!ids.has(id)) reportedUnreadableRef.current.delete(id);
      guardRef.current.retain(next.map((track) => track.recognitionKey).filter(Boolean));
      publish(next);
      for (const track of next) {
        if (!hasExhaustedLiveRead(track)) reportedUnreadableRef.current.delete(track.trackId);
        else if (!ocrBusy) reportExhausted(track.trackId);
      }
    };

    const reportExhausted = (trackId: string, crop = '', text = '') => {
      const track = tracksRef.current.find(value => value.trackId === trackId);
      if (!track || track.misses || !hasExhaustedLiveRead(track) || isReviewableLiveRead(track) || reportedUnreadableRef.current.has(trackId)) return;
      reportedUnreadableRef.current.add(trackId);
      onReviewRef.current?.({ trackId, title: 'Unknown Title', author: 'Unknown Author', isbn: '',
        confidence: 0, stableReads: 0, previewUrl: crop, rawText: text, unreadable: true, clipped: track.clipped });
    };

    const ocrTick = async () => {
      if (cancelled || hidden() || pausedRef.current || ocrBusy) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const rowAtCapture = resolveLiveRowFocus(tracksRef.current, focusedRowRef.current, focusedTrackIdsRef.current);
      const candidate = pickNextLiveOcrTrack(tracksRef.current, autoAddEnabled, rowAtCapture);
      if (!candidate) return;
      const orientation = nextLiveOrientation(candidate);
      const epochAtCapture = captureEpochRef.current;
      const capturedBox = candidate.observedBox ?? candidate.box;
      // Charge the attempt before capturing/awaiting OCR. A moved, missed,
      // failed or uncroppable track must yield to other eligible spines.
      const attemptedAt = Date.now();
      publish(tracksRef.current.map((track) => track.trackId === candidate.trackId
        ? recordLiveOcrAttempt(track, attemptedAt) : track));
      const crop = cropVideoSpineToDataUrl(video, capturedBox, orientation);
      if (!crop) { reportExhausted(candidate.trackId); return; }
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
        if (cancelled || hidden() || pausedRef.current || captureEpochRef.current !== epochAtCapture) return;
        const present = tracksRef.current.find((track) => track.trackId === candidate.trackId);
        if (!present || present.misses > 0 || Boolean(candidate.clipped) !== Boolean(present.clipped)
          || boxIoU(capturedBox, present.observedBox ?? present.box) < 0.5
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
        const editionChanged = Boolean(present.isbn && recognition.isbn && recognition.isbn !== present.isbn);
        const sameRead = recognitionKey(recognition) === ready.recognitionKey;
        // A text-only pass may fill unknown fields in review. It cannot
        // corroborate an ISBN or authorize an automatic write.
        const enriched = !recognition.isbn && present.isbn && ready.isbn === present.isbn
          && (ready.title !== present.title || ready.author !== present.author);
        if (recognition.conflictingIsbns || editionChanged) {
          onReviewRef.current?.({ ...recognition, trackId: ready.trackId, isbn: '', confidence: 0, stableReads: 0,
            previewUrl: crop, rawText: ocr.text ?? '', conflictingIsbns: true });
        } else if (isReviewableLiveRead(ready) && (sameRead || enriched)) {
          onReviewRef.current?.({ trackId: ready.trackId, title: ready.title, author: ready.author, isbn: ready.isbn,
            confidence: ready.readConfidence, stableReads: ready.stableReads, previewUrl: crop, rawText: ocr.text ?? '', clipped: ready.clipped });
        } else reportExhausted(ready.trackId, crop, ocr.text ?? '');
        if (!isReadyToAutoAdd(ready) || !sameRead || addBusy || pausedRef.current) return;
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
        // Failed OCR still consumes the bounded retry budget and produces an editable row.
        if (!cancelled && !hidden() && !pausedRef.current && captureEpochRef.current === epochAtCapture) reportExhausted(candidate.trackId, crop);
      } finally {
        ocrBusy = false;
      }
    };

    detectTick();
    const detectTimer = window.setInterval(detectTick, LIVE_DETECT_INTERVAL_MS);
    const ocrTimer = window.setInterval(() => { void ocrTick(); }, LIVE_OCR_INTERVAL_MS);

    const onVisibility = () => {
      captureEpochRef.current += 1;
      if (document.visibilityState !== 'hidden' && !cancelled) {
        // The physical view may have changed while the app was backgrounded.
        suspendTracks();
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
  }, [cameraError, cameraReady, enabled, videoRef, autoAddEnabled, suspendTracks]);

  return { tracks, sourceSize, retryUnresolved };
}
