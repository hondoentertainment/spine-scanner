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
import { LiveSessionSkip } from '../shelf/liveSession.ts';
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

export interface LiveReadPreview extends LiveAutoAddCandidate {
  stableReads: number;
  clipped?: boolean;
}

function currentCapture(tracks: LiveSpineTrack[], capture: LiveSpineTrack, row: number | null) {
  const track = tracks.find(item => item.trackId === capture.trackId);
  if (!track || track.misses || (row !== null && (track.rowIndex ?? 1) !== row)
    || Boolean(capture.clipped) !== Boolean(track.clipped)
    || boxIoU(capture.observedBox ?? capture.box, track.observedBox ?? track.box) < 0.5
    || !sameLiveAppearance(capture.appearance, track.appearance)) return undefined;
  return track;
}

interface UseLiveSpineLookOptions {
  enabled: boolean;
  cameraReady: boolean;
  cameraError: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  paused?: boolean;
  /** Keep current tracks when pausing only to edit a match. */
  preserveTracksOnPause?: boolean;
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
  preserveTracksOnPause = false,
  focusedRow = null,
  focusedTrackIds,
  runOcr,
  onAutoAdd,
  onReviewCandidate,
}: UseLiveSpineLookOptions): {
  tracks: LiveSpineTrack[];
  sourceSize: { width: number; height: number } | null;
  activeTrackId: string | null;
  latestRead: LiveReadPreview | null;
  retryUnresolved: () => void;
  skipLiveTrack: (track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>) => void;
  markLiveTrackAdded: (trackId: string, bookId: string) => void;
} {
  const autoAddEnabled = Boolean(onAutoAdd);
  const [tracks, setTracks] = useState<LiveSpineTrack[]>([]);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [latestRead, setLatestRead] = useState<LiveReadPreview | null>(null);
  const pendingRef = useRef<LiveSpineTrack | null>(null);
  const tracksRef = useRef<LiveSpineTrack[]>([]);
  const disputedRef = useRef(new Set<string>());
  const nextTrackNumber = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const guardRef = useRef(new LiveAddGuard());
  const skipRef = useRef(new LiveSessionSkip());
  const heldAddsRef = useRef(new Map<string, string>());
  const heldTrackAddsRef = useRef(new Map<string, string>());
  const preserveTracksRef = useRef(preserveTracksOnPause);
  const preservedPauseRef = useRef(false);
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
  const publishTracks = useCallback((next: LiveSpineTrack[]) => {
    const flagged = skipRef.current.apply(next).map((track) => {
      const byTrack = heldTrackAddsRef.current.get(track.trackId);
      const sameKey = track.recognitionKey
        ? next.filter((entry) => entry.recognitionKey === track.recognitionKey).length === 1
        : false;
      const held = byTrack ?? (sameKey && track.recognitionKey ? heldAddsRef.current.get(track.recognitionKey) : undefined);
      return held ? { ...track, added: true, addedBookId: held, skippedSession: false } : track;
    });
    tracksRef.current = flagged;
    // Retain the OCR key and retry budget for corroboration, but never show
    // disputed text in a pinned inspection, the overlay, or coverage counts.
    const disputed = disputedRef.current;
    setTracks(disputed.size ? flagged.map(track => disputed.has(track.trackId)
      ? { ...track, title: '', author: '', isbn: '', readConfidence: 0, stableReads: 0 }
      : track) : flagged);
  }, []);
  const invalidateCapture = useCallback(() => {
    captureEpochRef.current += 1;
    pendingRef.current = null;
    setActiveTrackId(null);
    setLatestRead(null);
  }, []);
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
    disputedRef.current.clear();
    resolutionRef.current = '';
    setTracks([]);
    setSourceSize(null);
  }, []);
  const skipLiveTrack = useCallback((
    track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>,
  ) => {
    const current = tracksRef.current.find((entry) => entry.trackId === track.trackId);
    skipRef.current.skip(current ?? track);
    const key = (current ?? track).recognitionKey;
    if (key) heldAddsRef.current.delete(key);
    heldTrackAddsRef.current.delete(track.trackId);
    publishTracks(tracksRef.current.map((entry) => (
      entry.trackId === track.trackId || skipRef.current.has(entry)
        ? { ...entry, added: false, skippedSession: true, addedBookId: '' }
        : entry
    )));
  }, [publishTracks]);

  const markLiveTrackAdded = useCallback((trackId: string, bookId: string) => {
    const track = tracksRef.current.find((entry) => entry.trackId === trackId);
    if (track) {
      skipRef.current.release(track);
      heldTrackAddsRef.current.set(trackId, bookId);
      if (track.recognitionKey) heldAddsRef.current.set(track.recognitionKey, bookId);
    }
    publishTracks(tracksRef.current.map((entry) => (
      entry.trackId === trackId
        ? { ...entry, added: true, skippedSession: false, skippedDuplicate: false, addedBookId: bookId }
        : entry
    )));
  }, [publishTracks]);

  const retryUnresolved = useCallback(() => {
    invalidateCapture();
    const next = retryVisibleLiveReads(tracksRef.current, resolveLiveRowFocus(tracksRef.current, focusedRowRef.current, focusedTrackIdsRef.current));
    for (const track of next) { if (!track.ocrAttempts) reportedUnreadableRef.current.delete(track.trackId); }
    publishTracks(next);
  }, [invalidateCapture, publishTracks]);

  useEffect(() => { onAutoAddRef.current = onAutoAdd; }, [onAutoAdd]);
  useEffect(() => { onReviewRef.current = onReviewCandidate; }, [onReviewCandidate]);
  useEffect(() => { runOcrRef.current = runOcr; }, [runOcr]);
  useEffect(() => { preserveTracksRef.current = preserveTracksOnPause; }, [preserveTracksOnPause]);
  useEffect(() => {
    if (pausedRef.current !== paused) {
      invalidateCapture();
      if (paused && preserveTracksRef.current) preservedPauseRef.current = true;
      // A pause allows physical movement. Do not transfer corroboration
      // to an unverified frame when the camera resumes.
      if (!paused && !preservedPauseRef.current) suspendTracks();
      if (!paused) preservedPauseRef.current = false;
    }
    pausedRef.current = paused;
  }, [paused, suspendTracks, invalidateCapture]);
  useEffect(() => {
    const oldIds = focusedTrackIdsRef.current;
    if (focusedRowRef.current === focusedRow && oldIds?.length === focusedTrackIds?.length
      && (!oldIds || oldIds.every((id, i) => id === focusedTrackIds?.[i]))) return;
    focusedRowRef.current = focusedRow;
    focusedTrackIdsRef.current = focusedTrackIds;
    if (focusedRow === null) suspendedRef.current = null;
    invalidateCapture();
  }, [focusedRow, focusedTrackIds, invalidateCapture]);

  useEffect(() => {
    const stopLook = () => {
      suspendTracks();
      guardRef.current.clear();
      skipRef.current.clear();
      heldAddsRef.current.clear();
      heldTrackAddsRef.current.clear();
      reportedUnreadableRef.current.clear();
      invalidateCapture();
    };

    if (!enabled || !cameraReady || cameraError) {
      stopLook();
      return;
    }

    let cancelled = false;
    let ocrBusy = false;
    let addBusy = false;
    const disputedTracks = disputedRef.current;
    const canvas = canvasRef.current ?? document.createElement('canvas');
    canvasRef.current = canvas;

    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const publish = (next: LiveSpineTrack[]) => {
      publishTracks(next);
      const row = resolveLiveRowFocus(next, focusedRowRef.current, focusedTrackIdsRef.current);
      // Invalidate a moved capture immediately, even if its box returns to
      // the original location before the worker finishes.
      if (pendingRef.current && !currentCapture(next, pendingRef.current, row)) {
        pendingRef.current = null;
        captureEpochRef.current += 1;
        setActiveTrackId(null);
      }
      setLatestRead(previous => {
        if (!previous) return null;
        const track = next.find(item => item.trackId === previous.trackId);
        return track && !track.misses && (row === null || (track.rowIndex ?? 1) === row)
          && Boolean(track.clipped) === Boolean(previous.clipped)
          && track.recognitionKey === recognitionKey(previous) && isReviewableLiveRead(track)
          ? previous : null;
      });
    };

    const detectTick = () => {
      if (cancelled || hidden() || pausedRef.current) return;
      const video = videoRef.current;
      const frame = video && readVideoAnalysisFrame(video, canvas);
      if (!frame) {
        if (tracksRef.current.length) {
          invalidateCapture();
          suspendTracks();
        }
        return;
      }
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
      for (const id of disputedTracks) if (!ids.has(id)) disputedTracks.delete(id);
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
        let ocr: OcrResult;
        pendingRef.current = candidate;
        setActiveTrackId(candidate.trackId);
        try {
          ocr = await runOcrRef.current(
            ocrCrop,
            `live-${candidate.trackId}`,
            extractIsbnCandidates,
            isValidIsbn,
            { psm: '6', skipCache: true, fast: true },
          );
        } finally {
          // A pending library save is not OCR. An obsolete worker must not
          // clear the indicator for a newer camera session.
          if (pendingRef.current === candidate) {
            pendingRef.current = null;
            setActiveTrackId(null);
          }
        }
        if (cancelled || hidden() || pausedRef.current || captureEpochRef.current !== epochAtCapture) return;
        const row = resolveLiveRowFocus(tracksRef.current, focusedRowRef.current, focusedTrackIdsRef.current);
        const present = currentCapture(tracksRef.current, candidate, row);
        if (!present) return;
        const recognition = readLiveRecognition(ocr.text ?? '', ocr.confidence);
        // A title-only pass cannot resolve a disputed edition by restoring
        // the ISBN still on the track. Wait for a fresh literal identifier.
        if (disputedTracks.has(present.trackId) && present.isbn && !recognition.isbn && !recognition.conflictingIsbns) return;
        const updated = tracksRef.current.map((track) => (
          track.trackId === candidate.trackId
            ? applyLiveOcrResult(track, recognition, orientation)
            : track
        ));
        const ready = updated.find((track) => track.trackId === candidate.trackId);
        if (!ready) return;
        const editionChanged = Boolean(present.isbn && recognition.isbn && recognition.isbn !== present.isbn);
        const sameRead = recognitionKey(recognition) === ready.recognitionKey;
        // A text-only pass may fill unknown fields in review. It cannot
        // corroborate an ISBN or authorize an automatic write.
        const enriched = !recognition.isbn && present.isbn && ready.isbn === present.isbn
          && (ready.title !== present.title || ready.author !== present.author);
        const disputed = recognition.conflictingIsbns || editionChanged;
        const reviewable = isReviewableLiveRead(ready) && (sameRead || enriched);
        if (disputed) disputedTracks.add(ready.trackId);
        else if (reviewable) disputedTracks.delete(ready.trackId);
        publish(updated);
        if (disputed) {
          setLatestRead(previous => previous?.trackId === ready.trackId
            || (present.isbn && previous?.isbn === present.isbn) ? null : previous);
          onReviewRef.current?.({ ...recognition, trackId: ready.trackId, isbn: '', confidence: 0, stableReads: 0,
            previewUrl: crop, rawText: ocr.text ?? '', conflictingIsbns: true });
        } else if (reviewable) {
          const read = { trackId: ready.trackId, title: ready.title, author: ready.author, isbn: ready.isbn,
            confidence: ready.readConfidence, stableReads: ready.stableReads, previewUrl: crop, clipped: ready.clipped };
          setLatestRead(read);
          onReviewRef.current?.({ ...read, rawText: ocr.text ?? '' });
        } else reportExhausted(ready.trackId, crop, ocr.text ?? '');
        if (!isReadyToAutoAdd(ready) || !sameRead || addBusy || pausedRef.current) return;
        if (preserveTracksRef.current) return;
        if (skipRef.current.has(ready)) return;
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
      invalidateCapture();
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
  }, [cameraError, cameraReady, enabled, videoRef, autoAddEnabled, suspendTracks, invalidateCapture, publishTracks]);

  return { tracks, sourceSize, activeTrackId, latestRead, retryUnresolved, skipLiveTrack, markLiveTrackAdded };
}
