import React, { useRef, useState, useCallback, useEffect, useEffectEvent } from 'react';
import { Camera, CameraOff, ChevronDown, Pause, Play, SlidersHorizontal, Loader2, Check, ImagePlus, Zap, X, Flashlight, Maximize2, Minimize2, HelpCircle, Settings, SwitchCamera, ZoomIn, ZoomOut, Layers } from 'lucide-react';
import { isValidIsbn, formatIsbnForDisplay } from '../utils/isbnValidation.ts';
import { extractIsbnCandidates } from '../utils/ocr.ts';
import { runBrowserShelfScan } from '../shelf/runBrowserShelfScan.ts';
import { probeShelfVisionAssist, requestShelfVisionAssist } from '../shelf/shelfVision.ts';
import {
  liveLookLooksDifficult,
  mergeVerifiedVisionIntoReview,
  prepareShelfVisionImage,
  readVisionAssistEnabled,
  shelfReviewLooksDifficult,
  verifyVisionBooks,
  writeVisionAssistEnabled,
} from '../shelf/visionAssist.ts';
import { collectLiveReviewRow, hasExhaustedLiveRead, summarizeVisibleRows, resolveLiveRowFocus, hasUserReviewedLiveCandidate, LiveReviewRejections, MAX_LIVE_REVIEW_ROWS, recognitionKey, type LiveReviewCandidate } from '../shelf/liveAutoAdd.ts';
import type { ShelfPhotoCoverage, ShelfReviewItem } from '../shelf/types.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import ShelfScanReview from './ShelfScanReview.tsx';
import VisionAssistControls from './VisionAssistControls.tsx';
import LiveShelfReadout from './LiveShelfReadout.tsx';
import { cropVideoSpineToDataUrl, type LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import LiveSpineOverlay from './LiveSpineOverlay.tsx';
import LiveSpineFixSheet from './LiveSpineFixSheet.tsx';
import LiveSessionReviewTray from './LiveSessionReviewTray.tsx';
import { useToast } from './Toast.tsx';
import { useBookStore } from '../store/useBookStore.ts';
import { useOcrEngine } from '../hooks/useOcrEngine.ts';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner.ts';
import { useCameraStream } from '../hooks/useCameraStream.ts';
import { useLiveSpineLook, type LiveAutoAddCandidate } from '../hooks/useLiveSpineLook.ts';
import type { LiveAutoAddRequest, LiveAutoAddResult } from '../hooks/useScanCapture.ts';
import { needsLiveReview, type LiveFixTarget, type LiveSessionAdd } from '../shelf/liveSession.ts';
import type { ShelfMetadataHit } from '../shelf/types.ts';
import { validatedCatalogIsbn } from '../shelf/catalogRanking.ts';
import { useFrameAveraging } from '../hooks/useFrameAveraging.ts';
import { useScanPipeline, assessVideoFrameQuality, CROP_MEDIUM, type OcrLanguage, type ScanProgress, type RunPipelineOptions, type ScanConfidenceBand, type ScanDetectionMethod } from '../hooks/useScanPipeline.ts';
import { buildErrorDiagnostics, formatDiagnostics } from '../utils/ocrDiagnostics.ts';
import type { LiveScanTelemetry } from '../hooks/useBarcodeScanner.ts';
import { hapticSuccess, hapticFailure, hapticHoldSteady } from '../utils/haptics.ts';
import DebugPanel from './DebugPanel.tsx';
import s from './Scanner.module.css';
import { uiContracts } from '../testing/uiContracts.ts';
import { e2eHooksEnabled, readE2EShelfPhoto, readE2EShelfReview } from '../lib/e2eHooks.ts';

/* ================================================================
 *  Types & Constants
 * ================================================================ */

export type ScanMode = 'auto' | 'barcode' | 'ocr' | 'shelf';

type ScanResultMeta = {
    detectionMethod?: ScanDetectionMethod;
    confidence?: number;
    confidenceBand?: ScanConfidenceBand;
};

function describeScanOutcome(
    isbn: string,
    outcome: 'queued' | 'full' | void | undefined,
): { announcement: string; status: string } {
    if (outcome === 'queued') {
        return {
            announcement: `Saved ISBN ${isbn} to add later.`,
            status: 'Saved on this device. It will sync when you are back online.',
        };
    }
    if (outcome === 'full') {
        return {
            announcement: '',
            status: 'Offline queue is full. Discard a failed scan, or connect and try again.',
        };
    }
    return {
        announcement: `Added ISBN ${isbn}.`,
        status: 'Added. Point at the next book.',
    };
}

const getScanResultSummary = (meta: ScanResultMeta): { title: string; detail: string } => {
    if (meta.detectionMethod === 'barcode') {
        return { title: 'Barcode found', detail: 'We read the ISBN. Adding the book next.' };
    }

    if (meta.detectionMethod === 'ocr-multilang') {
        const confidenceLabel = meta.confidence != null ? `${Math.round(meta.confidence)}% sure` : 'not sure how close';
        return { title: 'Spine match', detail: `We read the spine (${confidenceLabel}). Confirm it if it looks off.` };
    }

    if (meta.confidence != null) {
        const bandLabel = meta.confidenceBand === 'high' ? 'High' : meta.confidenceBand === 'medium' ? 'Medium' : 'Low';
        return { title: 'Spine match', detail: `${bandLabel} confidence. We'll add it if the ISBN checks out.` };
    }

    return { title: 'Spine match', detail: 'We read a likely ISBN from the spine.' };
};

interface ScannerProps {
    initialMode?: ScanMode;
    initialShelf?: boolean;
    shelfRequest?: number;
    shelfFile?: File | null;
    onShelfFileHandled?: () => void;
    onExitShelf?: () => void;
    onScan: (isbn: string, options?: { allowReview?: boolean; source?: 'scan' | 'manual' | 'ocr' | 'barcode' | 'suggestion' | 'photo'; imageDataUrl?: string }) => Promise<'queued' | 'full' | void> | 'queued' | 'full' | void;
    onPhotoCapture?: (imageDataUrl: string) => void;
    isScanning: boolean;
    batchMode?: boolean;
    onOpenSupport?: () => void;
    onOpenPrivacy?: () => void;
    onViewLibrary?: (isbn?: string) => void;
    /** Accepted shelf-photo rows. Return false to keep the review list open. */
    onShelfImport?: (items: ShelfReviewItem[]) => boolean | void;
    onLiveAutoAdd?: (request: LiveAutoAddRequest) => Promise<LiveAutoAddResult>;
    onUndoLiveAdd?: (bookId: string) => void;
    /** Pause live barcode detection while the reader is typing an ISBN. */
    liveScanPaused?: boolean;
    /** Focus the always-visible ISBN field after a miss. */
    onNeedManualIsbn?: () => void;
    /** Prefill the ISBN field when a near-miss needs editing. */
    onEditIsbn?: (isbn: string) => void;
}

const EMPTY_TELEMETRY: LiveScanTelemetry = {
    attempts: 0, nativeHits: 0, zxingHits: 0,
    confirmed: 0, cooldownSuppressed: 0, busySuppressed: 0,
};

const SCANNER_DEBUG_ENABLED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_SCANNER_DEBUG === 'true';

const SCAN_MODES: { mode: ScanMode; label: string; description: string }[] = [
    { mode: 'auto', label: 'Auto', description: 'Barcode, then the spine' },
    { mode: 'barcode', label: 'Barcode', description: 'The ISBN bars on the back' },
    { mode: 'ocr', label: 'Spine', description: 'The title on the spine' },
    { mode: 'shelf', label: 'Shelf', description: 'A row of books' },
];

const SCAN_GUIDANCE: Record<ScanMode, { title: string; pointAt: string; next: string; ready: string }> = {
    auto: {
        title: 'Scan a book',
        pointAt: 'Point at the barcode, or hold the camera on the spines.',
        next: 'Confirmed ISBNs can be added automatically. Review other spine matches before saving.',
        ready: 'Ready. Point at the barcode or a row of spines.',
    },
    barcode: {
        title: 'Scan a barcode',
        pointAt: 'Point at the ISBN barcode on the back cover.',
        next: 'Next, we look up the book and add it.',
        ready: 'Ready. Point at the barcode.',
    },
    ocr: {
        title: 'Scan a spine',
        pointAt: 'Point at the title on the spine and hold still.',
        next: 'Next, we read the title and you confirm the match.',
        ready: 'Ready. Point at the spine.',
    },
    shelf: {
        title: 'Scan a shelf',
        pointAt: 'Point at a row of spines so they fill the frame.',
        next: 'Move slowly across the row. Live matches collect for review; nothing is saved until you confirm.',
        ready: 'Ready. Point at the shelf.',
    },
};

/* ================================================================
 *  Component
 * ================================================================ */

const Scanner: React.FC<ScannerProps> = ({
    onScan,
    initialMode,
    initialShelf = false,
    shelfRequest = 0,
    shelfFile = null,
    onShelfFileHandled,
    onExitShelf,
    onPhotoCapture,
    isScanning,
    batchMode: batchModeProp = false,
    onOpenSupport,
    onOpenPrivacy,
    onShelfImport,
    onLiveAutoAdd,
    onUndoLiveAdd,
    onViewLibrary,
    liveScanPaused = false,
    onNeedManualIsbn,
    onEditIsbn,
}) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const requestedMode = initialMode ?? (initialShelf ? 'shelf' : 'auto');

    const [processing, setProcessing] = useState(false);
    const [status, setStatus] = useState(SCAN_GUIDANCE[requestedMode].ready);
    const [isbnSuggestions, setIsbnSuggestions] = useState<string[]>([]);
    const [repairedMap, setRepairedMap] = useState<Record<string, string>>({});
    const [debugLogs, setDebugLogs] = useState<string[]>([]);
    // Mirror of `debugLogs` for reads that must not invalidate dependent callbacks.
    // Without this, `capture` (below) lists `debugLogs` in its deps; every `addLog`
    // call recreates `capture`, which retriggers the auto-scan effect that calls
    // `addLog` again — an infinite render loop under React 19's scheduling.
    const debugLogsRef = useRef<string[]>([]);
    const [showDebug, setShowDebug] = useState(false);
    const [liveTelemetry, setLiveTelemetry] = useState<LiveScanTelemetry>({ ...EMPTY_TELEMETRY });
    const [liveQualityHint, setLiveQualityHint] = useState<'ready' | 'blurry' | 'dark' | 'blurry-dark' | null>(null);
    const [, setOcrReady] = useState(false);
    const [ocrLanguage] = useState<OcrLanguage>('both');
    const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
    const [scanSuccessFlash, setScanSuccessFlash] = useState(false);
    const [successAnnouncement, setSuccessAnnouncement] = useState('');
    const [ocrFallbackDismissed, setOcrFallbackDismissed] = useState(false);
    const [torchOn, setTorchOn] = useState(false);
    const [hasTorch, setHasTorch] = useState(false);
    const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
    const [zoomLevel, setZoomLevel] = useState(1);
    const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
    const [scanMode, setScanMode] = useState<ScanMode>(requestedMode);
    const [submitting, setSubmitting] = useState(false);
    const [lastScanMeta, setLastScanMeta] = useState<ScanResultMeta | null>(null);
    const [ocrElapsedSec, setOcrElapsedSec] = useState(0);
    const [shelfCoverage, setShelfCoverage] = useState<ShelfPhotoCoverage | null>(null);
    const [shelfItems, setShelfItems] = useState<ShelfReviewItem[] | null>(null);
    const [shelfPhotoUrl, setShelfPhotoUrl] = useState<string | null>(null);
    const [liveReviewRows, setLiveReviewRows] = useState<ShelfReviewItem[]>([]);
    const [focusedRow, setFocusedRow] = useState<number | null>(null);
    const [focusedTrackIds, setFocusedTrackIds] = useState<string[]>([]);
    const [liveHeld, setLiveHeld] = useState(false);
    const [expandedScanner, setExpandedScanner] = useState(requestedMode === 'shelf');
    const [selection, setSelection] = useState<{ id: string; crop: string } | null>(null);
    const [showScanningTools, setShowScanningTools] = useState(false);
    const [showSpineLabels, setShowSpineLabels] = useState(false);
    const reviewingLive = useRef(false);
    const liveRejections = useRef(new LiveReviewRejections());
    const [liveAdds, setLiveAdds] = useState<LiveSessionAdd[]>([]);
    const [liveFix, setLiveFix] = useState<LiveFixTarget | null>(null);
    const [visionAssistEnabled, setVisionAssistEnabled] = useState(() => readVisionAssistEnabled());
    const [visionNotice, setVisionNotice] = useState('');
    const [visionBoosting, setVisionBoosting] = useState(false);
    const accessToken = useAuthStore((state) => state.session?.access_token ?? null);
    const [handledFile, setHandledFile] = useState<File | null>(null);
    const pendingFile = shelfFile && shelfFile !== handledFile ? shelfFile : null;
    const [uploadingFile, setUploadingFile] = useState(false);
    const readingPhoto = Boolean(pendingFile || uploadingFile);
    // A launcher-provided gallery photo is a camera-free flow all the way
    // back to the launcher, including a failed read or dismissed review.
    const photoOnly = Boolean(shelfFile && onExitShelf);
    const photoReview = useRef(false);
    const previewActive = shelfItems === null;
    const immersive = expandedScanner && previewActive;
    const {
        ready: cameraReady,
        error: cameraError,
        rawError: cameraErrorDetail,
        stream: cameraStream,
        retry: retryCamera,
    } = useCameraStream(videoRef, facingMode, previewActive && !readingPhoto && !photoOnly);

    const abortControllerRef = useRef<AbortController | null>(null);
    const shelfReviewSessionRef = useRef(0);
    useEffect(() => {
        abortControllerRef.current = new AbortController();
        return () => { abortControllerRef.current?.abort(); };
    }, []);

    useEffect(() => {
        const seeded = readE2EShelfReview(e2eHooksEnabled());
        if (seeded && seeded.length > 0) {
            shelfReviewSessionRef.current += 1;
            setShelfItems(seeded);
            setShelfPhotoUrl(readE2EShelfPhoto(e2eHooksEnabled()));
        }
    }, []);
    const processingRef = useRef(false);
    const submittingRef = useRef(false);
    const videoTrackRef = useRef<MediaStreamTrack | null>(null);
    const cameraPanelRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const takePhotoInputRef = useRef<HTMLInputElement>(null);
    const firstSuggestionRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => { processingRef.current = processing; }, [processing]);
    const liveQualityHintRef = useRef(liveQualityHint);
    useEffect(() => { liveQualityHintRef.current = liveQualityHint; }, [liveQualityHint]);

    const autoScan = scanMode === 'auto';
    const shelfMode = scanMode === 'shelf';
    const shelfWorkspace = immersive && shelfMode && cameraReady && !cameraError && !processing && !isScanning && !submitting;
    const compactShelf = shelfWorkspace && !showScanningTools;
    const shelfTools = shelfWorkspace && showScanningTools;
    const unavailableShelf = immersive && shelfMode && Boolean(cameraError) && !processing;
    const liveLookEnabled = (autoScan || shelfMode) && previewActive;
    const liveBarcodeEnabled = scanMode !== 'ocr' && scanMode !== 'shelf';
    const batchFull = liveReviewRows.length >= MAX_LIVE_REVIEW_ROWS;
    const holdShelfFrame = shelfMode && (liveHeld || batchFull);

    const chooseMode = useCallback((mode: ScanMode) => {
        setScanMode(mode);
        setExpandedScanner(mode === 'shelf');
        setShowScanningTools(false);
        setFocusedRow(null);
        setFocusedTrackIds([]);
        setLiveHeld(false);
        setSelection(null);
        setStatus(SCAN_GUIDANCE[mode].ready);
    }, []);

    useEffect(() => { chooseMode(requestedMode); }, [chooseMode, requestedMode]);
    useEffect(() => {
        if (shelfRequest) chooseMode('shelf');
    }, [chooseMode, shelfRequest]);

    // Stop the displayed frame too, so the retained outlines still align
    // while the reader inspects a book. The stream stays connected.
    useEffect(() => {
        const video = videoRef.current;
        if (!holdShelfFrame || !previewActive || !cameraReady || !video) return;
        const stream = video.srcObject;
        const freeze = () => { if (!video.paused) video.pause(); };
        freeze();
        video.addEventListener('play', freeze);
        return () => {
            video.removeEventListener('play', freeze);
            // iOS may have paused the preview before the reader tapped Pause.
            // Resume that same attached stream even if we didn't pause it.
            if (!stream || !video.isConnected || video.srcObject !== stream) return;
            const recover = () => {
                if (video.isConnected && video.srcObject === stream) retryCamera();
            };
            try { void video.play()?.catch(recover); } catch { recover(); }
        };
    }, [holdShelfFrame, previewActive, cameraReady, cameraStream, retryCamera]);

    const submitScan = useCallback(async (
        isbn: string,
        options?: { allowReview?: boolean; source?: 'scan' | 'manual' | 'ocr' | 'barcode' | 'suggestion' | 'photo'; imageDataUrl?: string }
    ): Promise<'queued' | 'full' | void> => {
        submittingRef.current = true;
        setSubmitting(true);
        try {
            return await onScan(isbn, options);
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    }, [onScan]);

    const suggestionsCount = isbnSuggestions.length + Object.keys(repairedMap).length;
    useEffect(() => {
        if (suggestionsCount > 0) {
            const t = setTimeout(() => firstSuggestionRef.current?.focus({ preventScroll: true }), 0);
            return () => clearTimeout(t);
        }
    }, [suggestionsCount]);

    const { toast, toastDetail } = useToast();

    const addLog = useCallback((msg: string) => {
        console.log(`[Scanner] ${msg}`);
        setDebugLogs(prev => {
            const next = [msg, ...prev].slice(0, 50);
            debugLogsRef.current = next;
            return next;
        });
    }, []);

    useEffect(() => {
        if (!cameraError) return;
        addLog(`Camera error: ${cameraErrorDetail || cameraError}`);
    }, [cameraError, cameraErrorDetail, addLog]);

    useEffect(() => {
        if (!cameraStream) {
            videoTrackRef.current = null;
            return;
        }
        try {
            const track = cameraStream.getVideoTracks()[0];
            if (!track) return;
            videoTrackRef.current = track;
            const caps = track.getCapabilities?.() as Record<string, unknown> | undefined;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const advanced: Record<string, any> = {};
            if (caps?.focusMode) advanced.focusMode = 'continuous';
            if (caps?.torch) { advanced.torch = false; setHasTorch(true); }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const zCaps = caps?.zoom as any;
            if (zCaps && typeof zCaps === 'object' && zCaps.min != null && zCaps.max != null) {
                setZoomRange({ min: zCaps.min, max: zCaps.max, step: zCaps.step ?? 0.1 });
                setZoomLevel(1);
            }
            if (Object.keys(advanced).length > 0) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                track.applyConstraints({ advanced: [advanced] } as any)
                    .then(() => addLog(`Camera constraints applied: ${Object.keys(advanced).join(', ')}`))
                    .catch(() => { /* best effort */ });
            }
            const settings = track.getSettings?.();
            const w = settings?.width ?? 0;
            const h = settings?.height ?? 0;
            addLog(`Camera: ${w}x${h}${settings?.facingMode ? ` (${settings.facingMode})` : ''}${caps?.torch ? ' torch' : ''}${zCaps ? ` zoom ${zCaps.min}-${zCaps.max}x` : ''}`);
        } catch { /* best effort */ }
    }, [cameraStream, addLog]);

    const { preWarm, runOcr, runOcrWithLang, ocrState } = useOcrEngine({
        addLog, setStatus,
        onOcrReady: useCallback(() => setOcrReady(true), []),
    });

    const markLiveTrackAddedRef = useRef<(trackId: string, bookId: string) => void>(() => {});

    const handleLiveCandidate = useCallback(async (candidate: LiveAutoAddCandidate): Promise<'added' | 'duplicate' | 'skipped'> => {
        if (!onLiveAutoAdd || liveRejections.current.has(candidate)
            || hasUserReviewedLiveCandidate(liveReviewRows, candidate)) return 'skipped';
        const result = await onLiveAutoAdd({
            title: candidate.title,
            author: candidate.author,
            isbn: candidate.isbn,
            confidence: candidate.confidence,
            previewUrl: candidate.previewUrl,
        });
        if (result.status === 'added') {
            hapticSuccess();
            setLiveAdds((prev) => [{
                id: result.book.id,
                title: result.book.title,
                isbn: result.book.isbn,
                trackId: candidate.trackId,
                recognitionKey: recognitionKey(candidate),
            }, ...prev.filter((entry) => entry.id !== result.book.id)]);
            markLiveTrackAddedRef.current(candidate.trackId, result.book.id);
            setStatus(`Added ${result.book.title}. Undo if that was a mistake.`);
            return 'added';
        }
        if (result.status === 'duplicate' || result.status === 'queued') return 'duplicate';
        return 'skipped';
    }, [onLiveAutoAdd, liveReviewRows]);

    const handleLiveReviewCandidate = useCallback((candidate: LiveReviewCandidate) => {
        if (liveRejections.current.has(candidate)) return;
        setLiveReviewRows((rows) => collectLiveReviewRow(rows, candidate));
    }, []);

    const reviewLiveResults = () => {
        if (!liveReviewRows.length || processingRef.current) return;
        reviewingLive.current = true;
        shelfReviewSessionRef.current += 1;
        setShelfPhotoUrl(null);
        setShelfItems(liveReviewRows);
    };

    const { tracks: liveTracks, sourceSize: liveSourceSize, activeTrackId, latestRead, retryUnresolved, skipLiveTrack, markLiveTrackAdded } = useLiveSpineLook({
        enabled: liveLookEnabled,
        cameraReady,
        cameraError,
        videoRef,
        paused: processing || isScanning || liveScanPaused || liveHeld || submitting || batchFull || liveFix !== null,
        preserveTracksOnPause: liveFix !== null,
        focusedRow: shelfMode ? focusedRow : null,
        focusedTrackIds: shelfMode ? focusedTrackIds : undefined,
        runOcr,
        onReviewCandidate: handleLiveReviewCandidate,
        onAutoAdd: shelfMode ? undefined : handleLiveCandidate,
    });
    markLiveTrackAddedRef.current = markLiveTrackAdded;

    const toggleVisionAssist = useCallback((enabled: boolean) => {
        setVisionAssistEnabled(enabled);
        writeVisionAssistEnabled(enabled);
        if (!enabled) {
            setVisionNotice('');
            return;
        }
        setVisionNotice('When you use Vision Assist, the captured shelf frame is sent to the server for AI reading.');
        void probeShelfVisionAssist().then((probe) => {
            if (!probe.configured) setVisionNotice(probe.message);
        });
    }, []);

    const captureLiveFrame = useCallback((): string | null => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2) return null;
        canvas.width = video.videoWidth || 1280;
        canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.86);
    }, []);

    const boostWithVision = useCallback(async (imageSrc: string | null, mode: 'live' | 'review') => {
        if (!visionAssistEnabled) {
            setVisionNotice('Turn on Vision Assist first. The shelf frame is sent to the server only after you opt in.');
            return;
        }
        if (!imageSrc) {
            setVisionNotice('Capture a shelf photo first, then boost with AI Vision.');
            return;
        }
        const reviewSession = shelfReviewSessionRef.current;
        setVisionBoosting(true);
        setVisionNotice('Sending the captured shelf frame to the server for AI reading…');
        try {
            const prepared = await prepareShelfVisionImage(imageSrc);
            const result = await requestShelfVisionAssist(prepared, {
                accessToken,
            });
            if (mode === 'review' && shelfReviewSessionRef.current !== reviewSession) return;
            if (!result.ok) {
                setVisionNotice(result.message);
                return;
            }
            const verified = await verifyVisionBooks(result.books);
            if (mode === 'review') {
                if (shelfReviewSessionRef.current !== reviewSession) return;
                setShelfItems((current) => (
                    current ? mergeVerifiedVisionIntoReview(current, verified) : current
                ));
                const confirmed = verified.filter((book) => book.hit).length;
                setVisionNotice(confirmed > 0
                    ? `Vision Assist confirmed ${confirmed === 1 ? '1 book' : `${confirmed} books`} in the catalog. Review each row before adding.`
                    : 'Vision Assist finished. Catalog lookup could not confirm those reads, so they stay marked for review.');
                return;
            }
            setLiveReviewRows((rows) => mergeVerifiedVisionIntoReview(rows, verified));
            const confirmed = verified.filter((book) => book.hit).length;
            setVisionNotice(confirmed > 0
                ? `Vision Assist confirmed ${confirmed === 1 ? '1 book' : `${confirmed} books`} in the catalog. Review live results before adding.`
                : 'Vision Assist finished. Catalog lookup could not confirm those reads, so they stay marked for review.');
        } catch {
            setVisionNotice('Vision Assist could not read that photo. On-device scan is unchanged.');
        } finally {
            setVisionBoosting(false);
        }
    }, [accessToken, visionAssistEnabled]);

    const visibleRows = summarizeVisibleRows(liveTracks);
    const activeRowFocus = resolveLiveRowFocus(liveTracks, focusedRow, focusedTrackIds);
    const focusMissing = focusedRow !== null && (activeRowFocus === 0 || !visibleRows.some(row => row.rowIndex === activeRowFocus));
    const focusedRows = focusedRow === null ? visibleRows : visibleRows.filter(row => row.rowIndex === activeRowFocus);
    const coverage = focusedRows.reduce((sum, row) => ({
        detected: sum.detected + row.detected, read: sum.read + row.readable + row.completed,
        pending: sum.pending + row.pending, unreadable: sum.unreadable + row.unreadable, clipped: sum.clipped + row.clipped,
    }), { detected: 0, read: 0, pending: 0, unreadable: 0, clipped: 0 });
    const confirming = liveTracks.some(track => !track.misses && track.hits >= 2
        && (focusedRow === null || (track.rowIndex ?? 1) === activeRowFocus)
        && !track.added && !track.skippedDuplicate && !hasExhaustedLiveRead(track)
        && (track.stableReads < 2 || track.readConfidence < 0.72));
    const numbered = shelfMode ? liveTracks.filter(track => !track.misses && track.hits >= 2)
        .sort((a, b) => (a.rowIndex ?? 1) - (b.rowIndex ?? 1) || a.box.x - b.box.x) : [];
    // Keep a pinned crop for the tracker's brief missed-frame window. Never
    // reuse its old number, which may now identify a different visible book.
    const pinned = selection && liveTracks.find(track => track.trackId === selection.id
        && (track.misses || activeRowFocus === null || (track.rowIndex ?? 1) === activeRowFocus));
    const selected = selection && pinned ? { ...selection, retained: pinned } : null;
    useEffect(() => {
        if (selection && (!pinned || !compactShelf)) setSelection(null);
    }, [selection, pinned, compactShelf]);
    const inspectSpine = (track: LiveSpineTrack) => {
        if (selected?.id === track.trackId) { setSelection(null); return; }
        const crop = videoRef.current ? cropVideoSpineToDataUrl(videoRef.current, track.observedBox ?? track.box, track.preferredOrientation) : '';
        setSelection({ id: track.trackId, crop });
    };
    const focusLiveRow = (row: number | null) => {
        const ids = row === null ? [] : liveTracks.filter(track => !track.misses && track.hits >= 2
            && (track.rowIndex ?? 1) === row).map(track => track.trackId);
        if (row !== null && !ids.length) return;
        setSelection(null);
        setFocusedRow(row);
        setFocusedTrackIds(ids);
    };
    const inspectable = numbered.filter(track => activeRowFocus === null || activeRowFocus === (track.rowIndex ?? 1));
    const rowLabel = focusMissing ? 'Row out of view' : focusedRow !== null ? `Row ${activeRowFocus}`
        : visibleRows.length ? `${visibleRows.length} ${visibleRows.length === 1 ? 'row' : 'rows'}` : 'Looking for rows';
    const canRetryVisible = liveTracks.some((track) => !track.misses && !track.added && !track.skippedDuplicate
        && hasExhaustedLiveRead(track) && (!shelfMode || focusedRow === null || (track.rowIndex ?? 1) === activeRowFocus));
    const unreadableReviewCount = liveReviewRows.filter((item) => item.title === 'Unknown Title' && !item.isbn).length;

    const undoLiveAdd = useCallback((entry: LiveSessionAdd) => {
        if (!liveAdds.some((item) => item.id === entry.id)) return;
        if (entry.replacedBook) {
            useBookStore.getState().removeBook(entry.id);
            useBookStore.getState().addBook(entry.replacedBook);
        } else {
            onUndoLiveAdd?.(entry.id);
        }
        const track = liveTracks.find((item) => item.trackId === entry.trackId || (entry.recognitionKey && item.recognitionKey === entry.recognitionKey));
        skipLiveTrack(track ?? {
            trackId: entry.trackId,
            recognitionKey: entry.recognitionKey,
            isbn: entry.isbn,
            title: entry.title,
            author: '',
        });
        setLiveAdds((prev) => prev.filter((item) => item.id !== entry.id));
        setStatus(`Removed ${entry.title}. That spine will stay skipped for this session.`);
    }, [liveAdds, liveTracks, onUndoLiveAdd, skipLiveTrack]);

    const toastedLiveAddIds = useRef(new Set<string>());
    useEffect(() => {
        const latest = liveAdds[0];
        if (!latest || toastedLiveAddIds.current.has(latest.id)) return;
        toastedLiveAddIds.current.add(latest.id);
        toast(`Added ${latest.title}`, 'success', 8000, undefined, {
            label: 'Undo',
            onClick: () => undoLiveAdd(latest),
        });
    }, [liveAdds, toast, undoLiveAdd]);

    const openLiveFix = useCallback((track: LiveSpineTrack) => {
        const video = videoRef.current;
        const previewUrl = (video ? cropVideoSpineToDataUrl(video, track.observedBox ?? track.box, track.preferredOrientation) : '')
            || track.previewUrl
            || '';
        setLiveFix({ track, previewUrl });
    }, []);

    const confirmLiveFix = useCallback(async (hit: ShelfMetadataHit) => {
        if (!liveFix || !onLiveAutoAdd) return;
        if (!validatedCatalogIsbn(hit.isbn)) {
            toast('That match has no confirmed ISBN. Review it before adding.', 'info');
            return;
        }
        const { track, previewUrl } = liveFix;
        const existing = liveAdds.find((entry) => entry.trackId === track.trackId || (track.recognitionKey && entry.recognitionKey === track.recognitionKey));
        const previousId = track.addedBookId || existing?.id;
        const replacedBook = previousId ? useBookStore.getState().books.find((book) => book.id === previousId) : undefined;
        const result = await onLiveAutoAdd({
            title: hit.title,
            author: hit.author,
            isbn: hit.isbn,
            confidence: 0.95,
            previewUrl,
            replaceBookId: previousId,
        });
        if (result.status === 'added') {
            hapticSuccess();
            markLiveTrackAdded(track.trackId, result.book.id);
            setLiveAdds((prev) => [{
                id: result.book.id,
                title: result.book.title,
                isbn: result.book.isbn,
                trackId: track.trackId,
                recognitionKey: track.recognitionKey || recognitionKey({ isbn: result.book.isbn, title: result.book.title, author: result.book.author }),
                replacedBook: replacedBook && replacedBook.id !== result.book.id ? replacedBook : undefined,
            }, ...prev.filter((entry) => entry.id !== result.book.id && entry.id !== previousId)]);
            setStatus(`Added ${result.book.title}. Undo if that was a mistake.`);
            setLiveFix(null);
        }
    }, [liveAdds, liveFix, markLiveTrackAdded, onLiveAutoAdd, toast]);

    const liveReviewTracks = liveTracks.filter(needsLiveReview);

    const isBusy = useCallback(
        () => processingRef.current || submittingRef.current || isScanning || liveScanPaused || isbnSuggestions.length > 0,
        [isScanning, liveScanPaused, isbnSuggestions.length]
    );
    const { tryBarcodeDecode, continuousActiveRef, setTelemetryCallback } = useBarcodeScanner({
        addLog, onScan: submitScan, isScanning, cameraReady, cameraError,
        webcamRef: videoRef as React.RefObject<HTMLVideoElement | { video: HTMLVideoElement | null } | null>,
        isBusy,
        enabled: liveBarcodeEnabled,
    });

    useEffect(() => {
        setTelemetryCallback(setLiveTelemetry);
    }, [setTelemetryCallback]);

    const { captureAveragedFrame } = useFrameAveraging();

    const { runPipeline } = useScanPipeline({
        addLog, setStatus, runOcr, runOcrWithLang, tryBarcodeDecode,
        onProgress: useCallback((p: ScanProgress) => setScanProgress(p), []),
        ocrLanguage,
        scanMode: scanMode === 'shelf' ? 'auto' : scanMode,
    });

    useEffect(() => {
        preWarm();
    }, [preWarm]);
    useEffect(() => {
        if (cameraReady && !cameraError) preWarm();
    }, [cameraReady, cameraError, preWarm]);

    const inOcrPhase = processing && scanProgress && (scanProgress.phase === 'ocr' || scanProgress.phase === 'ocr-multilang');
    useEffect(() => {
        if (!inOcrPhase) {
            setOcrElapsedSec(0);
            return;
        }
        setOcrElapsedSec(0);
        const start = Date.now();
        const interval = setInterval(() => setOcrElapsedSec(Math.floor((Date.now() - start) / 1000)), 1000);
        return () => clearInterval(interval);
    }, [inOcrPhase]);

    useEffect(() => {
        if (!cameraReady || cameraError || processing || isScanning) {
            setLiveQualityHint(null);
            return;
        }
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas) return;

        const interval = setInterval(() => {
            if (!video || video.readyState < 2 || processingRef.current || isScanning) return;
            const quality = assessVideoFrameQuality(video, canvas, CROP_MEDIUM);
            if (quality.isBlurry && quality.isDark) {
                setLiveQualityHint('blurry-dark');
            } else if (quality.isBlurry) {
                setLiveQualityHint('blurry');
            } else if (quality.isDark) {
                setLiveQualityHint('dark');
            } else {
                setLiveQualityHint('ready');
            }
        }, 600);
        return () => clearInterval(interval);
    }, [cameraReady, cameraError, processing, isScanning]);

    const processShelf = useCallback(async (imageSrc: string) => {
        if (!imageSrc || processingRef.current || isScanning) return;
        const signal = abortControllerRef.current?.signal;
        processingRef.current = true;
        setProcessing(true);
        setScanProgress(null);
        setStatus('Looking for books on the shelf…');
        setShelfCoverage(null);
        setIsbnSuggestions([]);
        setRepairedMap({});
        setLastScanMeta(null);
        try {
            const items = await runBrowserShelfScan(imageSrc, {
                signal,
                onProgress: setStatus,
                onCoverage: setShelfCoverage,
                recognizeText: async (crop, regionId) => {
                    if (!crop) return { text: '', confidence: 0 };
                    const ocr = await runOcr(crop, `shelf-${regionId}`, extractIsbnCandidates, isValidIsbn, { psm: '6', skipCache: true, fast: true });
                    return { text: ocr.text ?? '', confidence: ocr.confidence };
                },
            });
            if (signal?.aborted) {
                setStatus('Cancelled. Point at the shelf again.');
                return;
            }
            if (items.length === 0) {
                hapticFailure();
                if (visionAssistEnabled) {
                    shelfReviewSessionRef.current += 1;
                    setShelfPhotoUrl(imageSrc);
                    setShelfItems([]);
                    setStatus('On-device scan found no books. Boost with AI Vision, or scan another photo.');
                    return;
                }
                setStatus('No books in that photo. Move closer, or scan one book.');
                toast('No books in that photo.', 'warning');
                return;
            }
            hapticSuccess();
            shelfReviewSessionRef.current += 1;
            reviewingLive.current = false;
            setShelfPhotoUrl(imageSrc);
            setShelfItems(items);
            setStatus(`Found ${items.length === 1 ? '1 book' : `${items.length} books`}. Keep, edit, or skip each one.`);
            return true;
        } catch (err: unknown) {
            if (signal?.aborted) {
                setStatus('Cancelled. Point at the shelf again.');
                return;
            }
            hapticFailure();
            const msg = err instanceof Error ? err.message : String(err);
            addLog(`SHELF SCAN ERROR: ${msg}`);
            setStatus('Could not read that photo. Try again, or scan one book.');
            toast('Could not read that photo. Try again.', 'error');
        } finally {
            processingRef.current = false;
            setProcessing(false);
        }
    }, [addLog, isScanning, runOcr, toast, visionAssistEnabled]);

    const capture = useCallback(async () => {
        const video = videoRef.current;
        if (!video || processingRef.current || isScanning) return;

        const canvas = canvasRef.current;
        if (!canvas) { addLog('Error: Missing canvas'); return; }
        if (video.readyState < 2) {
            addLog('Error: Video not ready');
            setStatus('Starting the camera…');
            return;
        }

        let imageSrc: string | null = await captureAveragedFrame(video);
        if (!imageSrc) {
            canvas.width = video.videoWidth || 1280;
            canvas.height = video.videoHeight || 720;
            const ctx = canvas.getContext('2d');
            if (!ctx) { addLog('Error: No canvas context'); return; }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            imageSrc = canvas.toDataURL('image/jpeg', 0.92);
            addLog('Used manual canvas capture fallback');
        }
        if (!imageSrc) { addLog('Error: Failed to capture frame'); return; }

        if (scanMode === 'shelf') {
            await processShelf(imageSrc);
            return;
        }

        processingRef.current = true;
        setProcessing(true);
        setScanProgress(null);
        setStatus(scanMode === 'ocr' ? 'Reading the spine…' : 'Reading the barcode…');
        setIsbnSuggestions([]);
        setRepairedMap({});
        setLastScanMeta(null);

        try {
            const img = new Image();
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Image load timed out after 10s')), 10000);
                img.onload = () => { clearTimeout(timer); resolve(); };
                img.onerror = () => { clearTimeout(timer); reject(new Error('Failed to load captured image')); };
                img.src = imageSrc;
            });

            addLog(`Frame: ${img.width}x${img.height}`);
            const pipelineOpts: RunPipelineOptions = { signal: abortControllerRef.current?.signal };
            const result = await runPipeline(img, canvas, '', pipelineOpts);

            if (abortControllerRef.current?.signal.aborted) {
                setStatus('Cancelled. Point at the book again.');
                return;
            }

            if (result.isbn) {
                setLastScanMeta({
                    detectionMethod: result.detectionMethod,
                    confidence: result.confidence,
                    confidenceBand: result.confidenceBand,
                });
                hapticSuccess();
                setScanSuccessFlash(true);
                setTimeout(() => setScanSuccessFlash(false), 800);
                const outcome = await submitScan(result.isbn, {
                    source: scanMode === 'ocr' ? 'ocr' : scanMode === 'barcode' ? 'barcode' : 'scan',
                    imageDataUrl: imageSrc,
                });
                const described = describeScanOutcome(result.isbn, outcome);
                if (described.announcement) {
                    setSuccessAnnouncement(described.announcement);
                    setTimeout(() => setSuccessAnnouncement(''), 1500);
                }
                setStatus(described.status);
                setIsbnSuggestions([]);
            } else if (result.suggestions.length > 0 || (result.repairedMap && Object.keys(result.repairedMap).length > 0)) {
                setLastScanMeta(null);
                setIsbnSuggestions(result.suggestions);
                setRepairedMap(result.repairedMap ?? {});
                setExpandedScanner(false); onNeedManualIsbn?.();
                setStatus(autoScan
                    ? 'Still looking. Keep the book in view.'
                    : 'Tap a match below.');
            } else {
                setLastScanMeta(null);
                hapticFailure();
                if (!autoScan) {
                    setStatus(scanMode === 'ocr'
                        ? 'No match. Hold still, or type the ISBN.'
                        : 'No match. Move closer, or type the ISBN.');
                    setExpandedScanner(false); onNeedManualIsbn?.();
                    const diag = result.diagnostics;
                    if (diag && (diag.skipReason || diag.quality?.isBlurry || diag.quality?.isDark)) {
                        toastDetail({
                            message: 'This picture is hard to read.',
                            type: 'warning',
                            details: formatDiagnostics(diag),
                        });
                    }
                } else {
                    setStatus('Still looking. Keep the barcode or spine in view.');
                }
            }
        } catch (err: unknown) {
            setLastScanMeta(null);
            hapticFailure();
            const msg = err instanceof Error ? err.message : String(err);
            addLog(`SCAN ERROR: ${msg}`);
            const isOcrWorkerError = /timeout|tesseract|worker|module|fallback|one-shot/i.test(msg);
            setStatus(isOcrWorkerError
                ? 'The scanner is busy. Add a photo, or type the ISBN.'
                : 'That scan did not work. Try again, or type the ISBN.');
            setExpandedScanner(false); onNeedManualIsbn?.();
            if (SCANNER_DEBUG_ENABLED) setShowDebug(true);
            toastDetail({
                message: isOcrWorkerError
                    ? 'Scanner is busy. Add a photo or type the ISBN.'
                    : 'Scan failed. Try a photo or type the ISBN.',
                type: 'error',
                details: buildErrorDiagnostics(msg, debugLogsRef.current),
            });
        } finally {
            processingRef.current = false;
            setProcessing(false);
        }
    }, [submitScan, isScanning, runPipeline, addLog, toastDetail, captureAveragedFrame, autoScan, scanMode, processShelf, onNeedManualIsbn]);

    const processFile = useCallback(async (file: File, mode: ScanMode) => {
        const signal = abortControllerRef.current?.signal;
        addLog(`Photo upload: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`);

        let imageSrc: string;
        try {
            imageSrc = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.onerror = () => reject(new Error('Failed to read file'));
                reader.readAsDataURL(file);
            });
        } catch {
            if (!signal?.aborted) toast('Could not read that photo.', 'error');
            return;
        }

        if (signal?.aborted) return;
        if (mode === 'shelf') {
            if (photoOnly) setShelfPhotoUrl(imageSrc);
            return processShelf(imageSrc);
        }

        processingRef.current = true;
        setProcessing(true);
        setScanProgress(null);
        setStatus('Reading your photo…');
        setIsbnSuggestions([]);
        setRepairedMap({});
        setLastScanMeta(null);

        try {
            const img = new Image();
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Image load timed out after 10s')), 10000);
                img.onload = () => { clearTimeout(timer); resolve(); };
                img.onerror = () => { clearTimeout(timer); reject(new Error('Failed to load image')); };
                img.src = imageSrc;
            });

            const canvas = canvasRef.current;
            if (!canvas) { addLog('Error: Missing canvas'); return; }

            addLog(`Photo: ${img.width}x${img.height}`);
            const pipelineOpts: RunPipelineOptions = { signal: abortControllerRef.current?.signal };
            const result = await runPipeline(img, canvas, 'photo-', pipelineOpts);

            if (abortControllerRef.current?.signal.aborted) {
                setStatus('Cancelled. Point at the book again.');
                return;
            }

            if (result.isbn) {
                setLastScanMeta({
                    detectionMethod: result.detectionMethod,
                    confidence: result.confidence,
                    confidenceBand: result.confidenceBand,
                });
                hapticSuccess();
                setScanSuccessFlash(true);
                setTimeout(() => setScanSuccessFlash(false), 800);
                const outcome = await submitScan(result.isbn, {
                    source: mode === 'ocr' ? 'ocr' : mode === 'barcode' ? 'barcode' : 'scan',
                    imageDataUrl: imageSrc,
                });
                const described = describeScanOutcome(result.isbn, outcome);
                if (described.announcement) {
                    setSuccessAnnouncement(described.announcement);
                    setTimeout(() => setSuccessAnnouncement(''), 1500);
                }
                setStatus(described.status);
                setIsbnSuggestions([]);
            } else if (result.suggestions.length > 0 || (result.repairedMap && Object.keys(result.repairedMap).length > 0)) {
                setLastScanMeta(null);
                setIsbnSuggestions(result.suggestions);
                setRepairedMap(result.repairedMap ?? {});
                setExpandedScanner(false); onNeedManualIsbn?.();
                setStatus('Tap a match below.');
            } else {
                setLastScanMeta(null);
                hapticFailure();
                setStatus('Could not read that photo. Try a clearer one, or type the ISBN.');
                setExpandedScanner(false); onNeedManualIsbn?.();
                if (onPhotoCapture) {
                    toast('No ISBN in that photo. You can still save it.', 'info', 7000, undefined, {
                        label: 'Save photo',
                        onClick: () => onPhotoCapture(imageSrc),
                    });
                }
                const diag = result.diagnostics;
                if (diag && (diag.skipReason || diag.quality?.isBlurry || diag.quality?.isDark)) {
                    toastDetail({
                        message: 'This photo is hard to read.',
                        type: 'warning',
                        details: formatDiagnostics(diag),
                    });
                }
            }
        } catch (err: unknown) {
            setLastScanMeta(null);
            hapticFailure();
            const msg = err instanceof Error ? err.message : String(err);
            addLog(`PHOTO SCAN ERROR: ${msg}`);
            const isOcrWorkerError = /timeout|tesseract|worker|module|fallback|one-shot/i.test(msg);
            setStatus(isOcrWorkerError
                ? 'The scanner is busy. Try another photo, or type the ISBN.'
                : 'That photo did not work. Try another, or type the ISBN.');
            setExpandedScanner(false); onNeedManualIsbn?.();
            if (SCANNER_DEBUG_ENABLED) setShowDebug(true);
            toastDetail({
                message: isOcrWorkerError
                    ? 'Scanner is busy. Try another photo or type the ISBN.'
                    : 'Scan failed. Try another photo or type the ISBN.',
                type: 'error',
                details: buildErrorDiagnostics(msg, debugLogsRef.current),
            });
        } finally {
            processingRef.current = false;
            setProcessing(false);
        }
    }, [submitScan, runPipeline, addLog, toastDetail, toast, processShelf, onNeedManualIsbn, onPhotoCapture, photoOnly]);

    const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file || processingRef.current || isScanning) return;
        event.target.value = '';
        void processFile(file, scanMode);
    };

    const finishFile = useEffectEvent((file: File, openedReview: boolean) => {
        setUploadingFile(false);
        // An older completion must not clear a new file from the launcher.
        if (file !== shelfFile) return;
        setHandledFile(file);
        photoReview.current = photoOnly && openedReview;
        onShelfFileHandled?.();
        if (photoOnly && !openedReview) onExitShelf?.();
    });

    useEffect(() => {
        if (!shelfFile) { setHandledFile(null); return; }
        if (!pendingFile || uploadingFile || !previewActive || processing || isScanning) return;
        // The launch screen already obtained this File from a user gesture.
        // Start after the StrictMode setup/cleanup probe so its abort signal
        // cannot cancel or duplicate the first read.
        let disposed = false;
        queueMicrotask(() => {
            if (disposed || processingRef.current) return;
            setUploadingFile(true);
            void processFile(pendingFile, 'shelf').then(openedReview => {
                if (!abortControllerRef.current?.signal.aborted) finishFile(pendingFile, Boolean(openedReview));
            });
        });
        return () => { disposed = true; };
    }, [shelfFile, pendingFile, previewActive, processing, isScanning, processFile, uploadingFile]);

    useEffect(() => {
        if (!autoScan || cameraError) return;
        // Live look owns spine conversion in Auto mode. Keep the shutter and
        // barcode reader; skip the old full-frame reread so the preview stays live.
        if (liveLookEnabled && onLiveAutoAdd) {
            addLog('Live look started');
            setStatus('Hold the camera on the spines. Review title matches before adding them.');
            return () => { addLog('Live look stopped'); };
        }
        addLog('Auto-scan (OCR) started');
        setStatus('Hold still. Looking for a barcode or a spine.');
        const interval = setInterval(() => {
            if (!isBusy() && autoScan && liveQualityHintRef.current !== 'blurry' && liveQualityHintRef.current !== 'blurry-dark') capture();
        }, 2000);
        return () => { clearInterval(interval); addLog('Auto-scan (OCR) stopped'); };
    }, [autoScan, cameraError, capture, addLog, isBusy, liveLookEnabled, onLiveAutoAdd]);

    const containerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (e.key !== ' ' && e.key !== 'Enter') return;
            const active = document.activeElement as HTMLElement;
            if (active?.closest('button, input, textarea, select, summary, a, [contenteditable=true], [role=button], [role=radio]') && active !== containerRef.current) return;
            if (!containerRef.current?.contains(active)) return;
            e.preventDefault();
            const qualityBlocked = scanMode !== 'shelf' && (liveQualityHint === 'blurry' || liveQualityHint === 'blurry-dark');
            if (!processingRef.current && !isScanning && cameraReady && !qualityBlocked) {
                capture();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [capture, cameraReady, liveQualityHint, isScanning, scanMode]);


    const cancelScan = useCallback(() => {
        abortControllerRef.current?.abort();
        abortControllerRef.current = new AbortController();
        addLog('Scan cancelled by user');
    }, [addLog]);

    const toggleTorch = useCallback(async () => {
        const track = videoTrackRef.current;
        if (!track) return;
        const next = !torchOn;
        try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await track.applyConstraints({ advanced: [{ torch: next } as any] });
            setTorchOn(next);
            addLog(`Torch ${next ? 'on' : 'off'}`);
        } catch { /* torch not supported */ }
    }, [torchOn, addLog]);

    const toggleFullscreen = useCallback(() => {
        setExpandedScanner(!immersive);
        if (immersive && shelfMode) onExitShelf?.();
    }, [immersive, shelfMode, onExitShelf]);
    const exitFromKeyboard = useEffectEvent(toggleFullscreen);

    // A CSS viewport-sized workspace works in iOS Safari/PWAs without the
    // Fullscreen API, while keeping the same video mounted and controls usable.
    useEffect(() => {
        if (!immersive) return;
        const root = containerRef.current;
        if (!root) return;
        const previousFocus = document.activeElement as HTMLElement | null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        root.focus({ preventScroll: true });
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                exitFromKeyboard();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, a[href], [tabindex="0"]'))
                .filter(el => el.getClientRects().length > 0 && !el.closest('details:not([open]) :not(summary)'));
            const first = focusable[0];
            const last = focusable.at(-1);
            if (!first || !last) { event.preventDefault(); root.focus(); return; }
            if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
                event.preventDefault(); last.focus();
            } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
                event.preventDefault(); first.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = previousOverflow;
            if (previousFocus?.isConnected && root.isConnected && root.contains(document.activeElement)) previousFocus.focus({ preventScroll: true });
        };
    }, [immersive]);

    const switchCamera = useCallback(() => {
        const next = facingMode === 'environment' ? 'user' : 'environment';
        setFacingMode(next);
        setHasTorch(false);
        setTorchOn(false);
        setZoomLevel(1);
        setZoomRange(null);
        addLog(`Switching camera to ${next}`);
    }, [facingMode, addLog]);

    const changeZoom = useCallback(async (level: number) => {
        const track = videoTrackRef.current;
        if (!track || !zoomRange) return;
        const clamped = Math.min(zoomRange.max, Math.max(zoomRange.min, level));
        try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await track.applyConstraints({ advanced: [{ zoom: clamped } as any] });
            setZoomLevel(clamped);
        } catch { /* zoom not supported */ }
    }, [zoomRange]);

    const getSimpleHint = (): string => {
        if (shelfMode) {
            if (batchFull) return 'Batch full. Review to continue.';
            if (liveHeld) return coverage.detected ? 'Tap a spine to inspect' : 'Resume to look for books';
            if (focusMissing) return 'Reframe or choose All rows';
            if (ocrState === 'loading') return 'Starting text reader…';
            if (liveQualityHint === 'dark' || liveQualityHint === 'blurry-dark') return 'Add light to the shelf';
            if (!coverage.detected) return 'Frame the full height of the spines';
            if (coverage.clipped) return 'Bring edge books fully into view';
            if (coverage.unreadable) return 'Move closer, then tap Retry';
            if (liveQualityHint === 'blurry') return 'Hold still to sharpen the text';
            if (coverage.pending === 0) return confirming ? 'Hold steady to confirm' : 'Pan slowly to the next books';
            if (visibleRows.length > 1 && focusedRow === null) return 'Tap a row to focus on it';
            return 'Hold steady while reading';
        }
        if (scanMode === 'ocr') {
            if (liveQualityHint === 'blurry' || liveQualityHint === 'blurry-dark') return 'Hold still. Point at the spine.';
            if (liveQualityHint === 'dark') return 'Too dark. Point at the spine in better light.';
            return 'Point at the spine';
        }
        if (liveQualityHint === 'ready') return 'Looks good. Tap Scan.';
        if (liveQualityHint === 'blurry') return 'Hold still.';
        if (liveQualityHint === 'dark') return hasTorch && !torchOn ? 'Too dark. Tap the flashlight.' : 'Too dark. Add light.';
        if (liveQualityHint === 'blurry-dark') return 'Hold still and add light.';
        if (autoScan && liveTracks.length > 0) return 'Spines outlined. Hold steady.';
        return scanMode === 'barcode' ? 'Point at the barcode' : 'Point at the barcode or the spine';
    };

    const scanResultSummary = lastScanMeta ? getScanResultSummary(lastScanMeta) : null;

    const getProgressPercent = (): number => {
        if (!scanProgress || scanProgress.totalPasses == null || scanProgress.totalPasses <= 0) return 0;
        const completedPasses = Math.max(0, (scanProgress.currentPass ?? 0) - 1);
        const withinPass = (scanProgress.passProgress ?? 0) / 100;
        return Math.min(100, Math.max(0, ((completedPasses + withinPass) / scanProgress.totalPasses) * 100));
    };

    /* Render */

    const guidance = SCAN_GUIDANCE[scanMode];
    const systemStatusLabel = readingPhoto ? 'Reading photo' : cameraError ? 'No camera' : !cameraReady ? 'Starting camera' : 'Camera ready';
    const systemDotClass = cameraError ? s.systemDotError : !cameraReady ? s.systemDotWarning : '';
    const qualityBlocked = !shelfMode && (liveQualityHint === 'blurry' || liveQualityHint === 'blurry-dark');
    const photoCaptureLabel = shelfMode ? 'Take shelf photo' : 'Take photo of ISBN';
    const galleryLabel = shelfMode ? 'Upload shelf photo' : 'Add from photo';
    const layout = [
        s.scannerLayout, shelfMode && s.shelfLayout, immersive ? s.immersiveScanner : s.standardScanner,
        photoOnly && s.photoWorkspace, compactShelf && s.compactShelf, shelfTools && s.shelfTools, unavailableShelf && s.unavailableShelf,
    ].filter(Boolean).join(' ');

    if (shelfItems) {
        return (
            <ShelfScanReview
                items={shelfItems}
                live={reviewingLive.current}
                coverage={reviewingLive.current ? undefined : shelfCoverage ?? undefined}
                photoUrl={shelfPhotoUrl ?? undefined}
                onChange={setShelfItems}
                visionAssistEnabled={visionAssistEnabled}
                onVisionAssistToggle={toggleVisionAssist}
                visionBoosting={visionBoosting}
                visionNotice={visionNotice}
                showVisionBoost={visionAssistEnabled && (shelfReviewLooksDifficult(shelfItems) || shelfItems.length === 0)}
                onBoostVision={() => { void boostWithVision(shelfPhotoUrl, 'review'); }}
                onRemove={(item) => {
                    if (reviewingLive.current) liveRejections.current.remember(item);
                }}
                onCancel={() => {
                    shelfReviewSessionRef.current += 1;
                    if (reviewingLive.current) setLiveReviewRows(shelfItems);
                    reviewingLive.current = false;
                    setShelfItems(null);
                    setShelfPhotoUrl(null);
                    setVisionNotice('');
                    setStatus(SCAN_GUIDANCE.shelf.ready);
                    if (photoReview.current) onExitShelf?.();
                    photoReview.current = false;
                }}
                onConfirm={(items) => {
                    const accepted = onShelfImport?.(items);
                    if (accepted !== false) {
                        shelfReviewSessionRef.current += 1;
                        if (reviewingLive.current) {
                            // A confirmed batch closes its review queue, not the
                            // skipped rows the user left out of that confirmed batch.
                            for (const item of items) {
                                if (item.decision === 'reject') {
                                    liveRejections.current.remember(item);
                                }
                            }
                            setLiveReviewRows([]);
                        }
                        reviewingLive.current = false;
                        setShelfItems(null);
                        setShelfPhotoUrl(null);
                        if (photoReview.current) onExitShelf?.();
                        photoReview.current = false;
                    }
                }}
            />
        );
    }

    return (
      <>
        <div ref={containerRef} className={layout} tabIndex={0} role={immersive ? 'dialog' : undefined} aria-modal={immersive || undefined} aria-label={immersive ? 'Expanded book scanner' : "Book scanner: press Space or Enter to capture"} aria-busy={processing || isScanning}>

            {/* Left panel: controls */}
            <div className={s.controlsPanel}>
                <div className={`${s.systemStatus} ${cameraError ? s.systemStatusError : ''}`} role="status" aria-live="polite">
                    <span className={`${s.systemDot} ${systemDotClass}`} />
                    {systemStatusLabel}
                    {(isScanning || processing || submitting) && <Loader2 size={12} className="animate-spin" />}
                </div>

                <h2 className={s.panelTitle}>{guidance.title}</h2>
                <p className={s.panelDescription}>
                    {guidance.pointAt} {guidance.next}
                </p>

                {/* Scan mode selector */}
                <div className={s.scanModeSelector} role="radiogroup" aria-label="Scan mode">
                    {SCAN_MODES.map(({ mode, label, description }) => (
                        <button key={mode} type="button"
                            role="radio" aria-checked={scanMode === mode}
                            aria-label={`${label}: ${description}`}
                            className={`${s.scanModeBtn} ${scanMode === mode ? s.scanModeBtnActive : ''}`}
                            onClick={() => {
                                chooseMode(mode);
                                addLog(`Scan mode: ${label}`);
                            }}>
                            <span className={s.scanModeName}>{label}</span>
                            <span className={s.scanModeDesc}>{description}</span>
                        </button>
                    ))}
                </div>

                {!compactShelf && !shelfTools && !unavailableShelf && (
                    <VisionAssistControls
                        enabled={visionAssistEnabled}
                        onToggle={toggleVisionAssist}
                        showBoost={visionAssistEnabled && liveLookEnabled && liveLookLooksDifficult(liveTracks)}
                        boosting={visionBoosting}
                        notice={visionNotice}
                        onBoost={() => { void boostWithVision(captureLiveFrame(), 'live'); }}
                    />
                )}

                {compactShelf && (
                    <LiveShelfReadout spines={numbered} activeId={activeTrackId} latest={latestRead}
                        selection={selected} paused={liveHeld || batchFull} hint={getSimpleHint()}
                        onClear={() => setSelection(null)}
                        onPickMatch={openLiveFix} />
                )}

                {liveLookEnabled && (!cameraError || liveReviewRows.length > 0) && (
                    <div className={s.liveReviewPanel}>
                        <div className={s.liveReviewSummary}>
                            <p role="status" aria-live="polite">
                                <strong>{liveReviewRows.length} collected</strong>
                                {unreadableReviewCount > 0 && ` · ${unreadableReviewCount} unreadable`}
                                {liveReviewRows.length >= MAX_LIVE_REVIEW_ROWS ? ' · Batch full' : ''}
                            </p>
                            {shelfMode && !cameraError && <button type="button" className={s.pauseAction} disabled={batchFull} aria-pressed={liveHeld} onClick={() => setLiveHeld(value => !value)}>
                                {shelfWorkspace && (liveHeld ? <Play size={18} /> : <Pause size={18} />)}
                                {liveHeld ? 'Resume' : 'Pause'}</button>}
                            <button type="button" className={s.reviewAction} disabled={!liveReviewRows.length || processing || isScanning || submitting}
                                aria-label={`Review live results${liveReviewRows.length ? ` (${liveReviewRows.length})` : ''}`}
                                onClick={reviewLiveResults}>{compactShelf ? <>Review <span className={s.reviewCount}>{liveReviewRows.length}</span></> : `Review live results${liveReviewRows.length ? ` (${liveReviewRows.length})` : ''}`}</button>
                        </div>
                        {shelfMode && !cameraError && !shelfTools && (
                            <div className={s.coverageStrip}>
                              <details className={s.rowCoverage} aria-label="Visible shelf rows">
                                <summary className={s.coverageSummary}>
                                    {compactShelf && <Layers size={16} />}
                                    <span>
                                      <strong>{rowLabel}{coverage.detected > 0 && ` · ${coverage.read}/${coverage.detected} read`}</strong>
                                    </span>
                                    {compactShelf ? <ChevronDown size={16} /> : <span className={s.coverageToggle}>Details</span>}
                                </summary>
                                <div className={s.coverageBody}>
                                    <label htmlFor="shelf-row-focus">Read rows in view</label>
                                    <select id="shelf-row-focus" value={focusMissing ? 'lost' : activeRowFocus ?? 'all'}
                                      onChange={(e) => focusLiveRow(e.target.value === 'all' ? null : Number(e.target.value))}>
                                      <option value="all">All visible rows</option>
                                      {focusMissing && <option value="lost" disabled>Focused row left view</option>}
                                      {visibleRows.map((row) => <option key={row.rowIndex} value={row.rowIndex}>Row {row.rowIndex} · {row.detected} detected</option>)}
                                    </select>
                                    {compactShelf && inspectable.length > 0 && <>
                                      <label htmlFor="shelf-spine-select">Inspect a spine</label>
                                      <select id="shelf-spine-select" value={selected?.id ?? ''}
                                        onChange={(event) => {
                                            const match = inspectable.find(track => track.trackId === event.target.value);
                                            if (match) inspectSpine(match);
                                            else setSelection(null);
                                            event.target.closest('details')?.removeAttribute('open');
                                        }}>
                                        <option value="">Follow live reads</option>
                                        {selected && !numbered.includes(selected.retained) &&
                                            <option value={selected.id} disabled>Selected spine · looking…</option>}
                                        {inspectable.map(track => <option key={track.trackId} value={track.trackId}>
                                          Spine {numbered.indexOf(track) + 1} · Row {track.rowIndex ?? 1}
                                        </option>)}
                                      </select>
                                    </>}
                                    <ul className={s.rowCoverageList}>
                                      {visibleRows.map((row) => (
                                        <li key={row.rowIndex} className={focusedRow !== null && row.rowIndex !== activeRowFocus ? s.rowCoverageDim : ''}>
                                          <strong>Row {row.rowIndex}</strong>
                                          <span>{row.detected} detected · {row.readable + row.completed} read · {row.pending} reading{row.unreadable ? ` · ${row.unreadable} unreadable` : ''}{row.clipped ? ` · ${row.clipped} at edge` : ''}</span>
                                          <progress value={row.readable + row.completed} max={row.detected} aria-label={`Row ${row.rowIndex} readable or completed`} />
                                        </li>
                                      ))}
                                    </ul>
                                    {focusMissing && <p>Selected row is not in view. Reframe or select all rows.</p>}
                                    <p>Numbers run from left to right in each row. A dashed gold frame marks the current read. A check means the same book was read twice.</p>
                                </div>
                              </details>
                              {focusedRow !== null && <button className={s.pauseAction} type="button"
                                  onClick={() => focusLiveRow(null)}>All rows</button>}
                              {canRetryVisible && <button type="button" className={s.retryAction}
                                  disabled={processing || submitting || isScanning || liveHeld || batchFull}
                                  aria-label="Retry difficult spines in view" onClick={retryUnresolved}>Retry</button>}
                            </div>
                        )}
                        {!shelfMode && canRetryVisible && <button type="button" className={s.retryAction} disabled={processing || submitting || isScanning}
                            onClick={retryUnresolved}>Retry difficult spines in view</button>}
                    </div>
                )}

                {!shelfWorkspace && ocrState === 'fallback' && !ocrFallbackDismissed && (
                    <div className={s.ocrFallbackBanner} role="alert">
                        <p className={s.ocrFallbackTitle}>Text reading is in a slower mode</p>
                        <p className={s.ocrFallbackText}>Scanning still works. It may take longer.</p>
                        <div className={s.ocrFallbackActions}>
                            <button type="button" onClick={() => setOcrFallbackDismissed(true)} className={s.ocrFallbackDismiss}>
                                OK
                            </button>
                        </div>
                    </div>
                )}

                <div className={s.statusLine} role="status" aria-live="polite" aria-atomic="true">
                    <p className={s.statusHeading} id="status-text">
                        {processing ? (inOcrPhase ? `Reading the spine… ${ocrElapsedSec}s` : 'Looking…') : cameraError ? 'No camera' : 'Ready'}
                    </p>
                    <p className={s.statusText}>{status}</p>
                </div>

                {scanResultSummary && !processing && (
                    <div className={s.scanHealthCard} aria-live="polite">
                        <p className={s.scanHealthTitle}>{scanResultSummary.title}</p>
                        <p className={s.scanHealthText}>{scanResultSummary.detail}</p>
                    </div>
                )}

                {processing && scanProgress && (scanProgress.phase === 'ocr' || scanProgress.phase === 'ocr-multilang') && scanProgress.totalPasses != null && scanProgress.totalPasses > 0 && (
                    <div className={s.progressContainer} role="progressbar" aria-valuenow={Math.round(getProgressPercent())} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress">
                        <div className={s.progressBarTrack}>
                            <div className={s.progressBarFill} style={{ width: `${getProgressPercent()}%` }} />
                        </div>
                    </div>
                )}

                {processing && (shelfMode || (scanProgress && (scanProgress.phase === 'ocr' || scanProgress.phase === 'ocr-multilang'))) && (
                    <button type="button" onClick={cancelScan} className={s.cancelScanBtn} aria-label="Cancel scan">
                        <X size={16} /> Cancel
                    </button>
                )}

                {/* Hidden file inputs */}
                <input ref={fileInputRef} type="file" accept="image/*" data-testid={uiContracts.scannerFileInputTestId}
                    onChange={handleFileUpload} style={{ display: 'none' }} aria-hidden="true" />
                <input ref={takePhotoInputRef} type="file" accept="image/*" capture="environment"
                    onChange={handleFileUpload} style={{ display: 'none' }} aria-hidden="true" />

                <div className={s.captureActions}>
                {cameraError ? (
                    <div className={s.fallbackActions}>
                        <button type="button" onClick={() => fileInputRef.current?.click()} disabled={processing || isScanning}
                            className={s.primaryBtn}
                            title={shelfMode ? 'Choose a bookshelf photo from your library' : 'Choose a photo of the book from your library'}>
                            {processing ? <Loader2 className="animate-spin" size={24} /> : (
                                <span className={s.ctaIcon}><ImagePlus size={22} /></span>
                            )}
                            {processing ? 'Scanning...' : galleryLabel}
                        </button>
                        <button type="button" onClick={() => takePhotoInputRef.current?.click()} disabled={processing || isScanning}
                            className={s.secondaryBtn}
                            title={shelfMode ? 'Open the camera app to photograph a bookshelf' : 'Open the camera app to photograph the ISBN or barcode'}>
                            <span className={s.secondaryBtnIcon}><Camera size={16} /></span>
                            {photoCaptureLabel}
                        </button>
                        <button type="button" onClick={retryCamera} disabled={processing || isScanning}
                            className={s.secondaryBtn}>
                            Try camera again
                        </button>
                    </div>
                ) : (
                    <>
                        <button onClick={capture} disabled={processing || submitting || isScanning || !cameraReady || qualityBlocked}
                            aria-label={processing ? 'Scanning in progress' : qualityBlocked ? 'Hold steady to scan' : shelfMode ? 'Scan shelf' : 'Scan book'}
                            aria-describedby={compactShelf ? undefined : 'status-text'}
                            data-testid={uiContracts.scannerCaptureTestId}
                            className={s.primaryBtn}>
                            {processing ? <Loader2 className="animate-spin" size={24} /> : (
                                <span className={s.ctaIcon}><Camera size={24} /></span>
                            )}
                            {processing ? 'Looking…' : compactShelf ? 'Photo' : shelfMode ? 'Scan shelf' : 'Scan'}
                            {!processing && <span className={s.ctaSubtext}>{shelfMode ? 'Review a captured photo' : 'Then we add the book'}</span>}
                        </button>

                        <div className={s.secondaryRow}>
                            <button onClick={() => { hapticHoldSteady(); takePhotoInputRef.current?.click(); }} disabled={processing || isScanning}
                                aria-label={photoCaptureLabel}
                                className={s.secondaryBtn}
                                title={shelfMode ? 'Open camera to photograph a bookshelf' : 'Open camera to take a photo of the ISBN or barcode'}>
                                <span className={s.secondaryBtnIcon}><Camera size={16} /></span>
                                {shelfTools ? 'Camera' : photoCaptureLabel}
                            </button>
                            <button onClick={() => { hapticHoldSteady(); fileInputRef.current?.click(); }} disabled={processing || isScanning}
                                aria-label={galleryLabel}
                                className={s.secondaryBtn}
                                title={shelfMode ? 'Choose a bookshelf photo from your device' : 'Add a book from a photo on this device'}>
                                <span className={s.secondaryBtnIcon}><ImagePlus size={16} /></span>
                                {shelfTools ? 'Gallery' : galleryLabel}
                            </button>
                        </div>
                    </>
                )}

                    {immersive && shelfMode && !cameraError && (
                        <button type="button" className={s.toolsAction} aria-expanded={showScanningTools}
                            aria-label={showScanningTools ? 'Hide scanning tools' : 'Show scanning tools'}
                            onClick={() => setShowScanningTools(value => !value)}>
                            {showScanningTools ? <><Check size={18} /> Done</> : <><SlidersHorizontal size={18} /> Tools</>}
                        </button>
                    )}
                </div>

                {(isbnSuggestions.length > 0 || Object.keys(repairedMap).length > 0) && (
                    <div className={s.suggestionSection} role="group" aria-label="Possible matches" aria-live="polite">
                        <p className={s.suggestionHeader}>
                            {Object.keys(repairedMap).length > 0
                                ? 'Did you mean one of these?'
                                : 'Tap a match to add it.'}
                        </p>
                        <div className={s.suggestionRow}>
                        {Object.entries(repairedMap).map(([repaired, original], idx) => (
                            <button key={`rep-${repaired}`} ref={idx === 0 ? firstSuggestionRef : undefined} type="button"
                                onClick={() => { void submitScan(repaired, { source: 'suggestion' }); }}
                                className={`${s.suggestionBtn} ${s.repairBtn}`}
                                title={`Corrected from ${original}`}
                                aria-label={`Use ISBN ${repaired}`}>
                                <strong>{formatIsbnForDisplay(repaired)}</strong> <Check size={14} />
                            </button>
                        ))}
                        {isbnSuggestions.filter(c => !Object.keys(repairedMap).includes(c)).map((candidate, idx) => (
                            <button key={candidate} ref={Object.keys(repairedMap).length === 0 && idx === 0 ? firstSuggestionRef : undefined} type="button"
                                onClick={() => {
                                    if (isValidIsbn(candidate)) void submitScan(candidate, { source: 'suggestion' });
                                    else { setExpandedScanner(false); onEditIsbn?.(candidate); }
                                }}
                                className={s.suggestionBtn}
                                title={isValidIsbn(candidate) ? 'Tap to add this book' : 'Tap to edit and verify'}>
                                {formatIsbnForDisplay(candidate)}
                                {isValidIsbn(candidate)
                                    ? <Check size={14} style={{ color: '#22c55e' }} />
                                    : <span className={s.suggestionNote}>edit</span>}
                            </button>
                        ))}
                        </div>
                    </div>
                )}

                <div className={s.panelFooter}>
                    <button type="button" className={s.footerLink} onClick={onOpenSupport}>
                        <HelpCircle size={12} style={{ marginRight: '0.25rem', verticalAlign: 'middle' }} />
                        Help Center
                    </button>
                    <button type="button" className={s.footerLink} onClick={onOpenPrivacy}>
                        <Settings size={12} style={{ marginRight: '0.25rem', verticalAlign: 'middle' }} />
                        Privacy & camera
                    </button>
                </div>
            </div>

            {/* Right panel: camera feed */}
            <div ref={cameraPanelRef} className={`${s.cameraPanel} ${shelfMode ? s.shelfCameraPanel : ''}`} data-testid="scanner-camera">
                {/* muted + playsInline are required for iOS Safari autoplay. webkit-playsinline is set when the stream attaches. */}
                <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    disablePictureInPicture
                    style={{ width: '100%', height: '100%', objectFit: shelfMode ? 'contain' : 'cover', display: cameraError ? 'none' : 'block' }}
                />
                <canvas ref={canvasRef} style={{ display: 'none' }} />

                {!cameraReady && !cameraError && (
                    <div className={s.cameraLoadingOverlay} aria-hidden="true">
                        {photoOnly && shelfPhotoUrl
                            ? <img className={s.photoPreview} alt="" src={shelfPhotoUrl} />
                            : <div className={s.cameraLoadingSkeleton} />}
                        <p className={s.cameraLoadingText}>{readingPhoto ? 'Reading photo…' : 'Starting camera...'}</p>
                    </div>
                )}

                {scanSuccessFlash && (
                    <div className={s.successFlash} role="status" aria-live="polite">
                        <Check size={48} strokeWidth={3} />
                    </div>
                )}

                {successAnnouncement && (
                    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
                        {successAnnouncement}
                    </div>
                )}

                {/* Live Feed badge */}
                {!compactShelf && cameraReady && !cameraError && (
                    <div className={s.liveFeedBadge}>
                        <Zap size={12} /> Live Feed
                    </div>
                )}

                {/* Batch mode badge */}
                {!shelfWorkspace && batchModeProp && cameraReady && !cameraError && (
                    <div className={s.batchModeBadge} role="status" aria-label="Batch mode – stay on scanner">
                        <Layers size={12} /> Batch mode – stay on scanner
                    </div>
                )}

                {/* Camera control buttons */}
                <div className={s.cameraControls}>
                    {!compactShelf && cameraReady && !cameraError && <>
                        {hasTorch && (
                            <button type="button" onClick={toggleTorch}
                                className={`${s.cameraControlBtn} ${torchOn ? s.cameraControlBtnActive : ''}`}
                                aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}>
                                <Flashlight size={16} />
                            </button>
                        )}
                        <button type="button" onClick={switchCamera} className={s.cameraControlBtn}
                            aria-label={facingMode === 'environment' ? 'Switch to front camera' : 'Switch to rear camera'}>
                            <SwitchCamera size={16} />
                        </button>
                        {SCANNER_DEBUG_ENABLED && (
                            <button type="button" onClick={() => setShowDebug(prev => !prev)} className={s.cameraControlBtn} aria-label="Toggle scanner diagnostics">
                                <Settings size={16} />
                            </button>
                        )}
                    </>}
                    {shelfMode && cameraReady && !cameraError && <button type="button" onClick={() => setShowSpineLabels(value => !value)} className={`${s.cameraControlBtn} ${showSpineLabels ? s.cameraControlBtnActive : ''}`}
                        aria-label={showSpineLabels ? 'Hide spine labels' : 'Show spine labels'} aria-pressed={showSpineLabels} title={showSpineLabels ? 'Hide spine labels' : 'Show spine labels'}>
                        <span className={s.labelGlyph}>Aa</span>
                    </button>}
                    <button type="button" onClick={toggleFullscreen} className={s.cameraControlBtn} aria-label={immersive ? 'Exit expanded scanner' : 'Expand scanner'} title={immersive ? 'Exit expanded scanner' : 'Expand scanner'} aria-pressed={immersive}>
                        {immersive ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                    </button>
                </div>

                {/* Zoom controls */}
                {!compactShelf && cameraReady && !cameraError && zoomRange && zoomRange.max > 1 && (
                    <div className={s.zoomControls} data-testid="scanner-zoom">
                        <button type="button" onClick={() => changeZoom(zoomLevel - (zoomRange.step * 2 || 0.5))}
                            disabled={zoomLevel <= zoomRange.min}
                            className={s.zoomBtn} aria-label="Zoom out">
                            <ZoomOut size={14} />
                        </button>
                        <input type="range" className={s.zoomSlider}
                            min={zoomRange.min} max={zoomRange.max} step={zoomRange.step}
                            value={zoomLevel}
                            onChange={(e) => changeZoom(parseFloat(e.target.value))}
                            aria-label={`Zoom level ${zoomLevel.toFixed(1)}x`} />
                        <button type="button" onClick={() => changeZoom(zoomLevel + (zoomRange.step * 2 || 0.5))}
                            disabled={zoomLevel >= zoomRange.max}
                            className={s.zoomBtn} aria-label="Zoom in">
                            <ZoomIn size={14} />
                        </button>
                        <span className={s.zoomLabel}>{zoomLevel.toFixed(1)}x</span>
                    </div>
                )}

                {liveLookEnabled && cameraReady && !cameraError && (!batchFull || shelfMode) && (
                    <LiveSpineOverlay
                        tracks={liveTracks}
                        numbered={shelfMode ? numbered : undefined}
                        activeId={shelfMode ? activeTrackId : null}
                        latestId={shelfMode && !selected ? latestRead?.trackId : null}
                        selectedId={selected?.id}
                        onInspect={compactShelf ? inspectSpine : undefined}
                        onFix={!shelfMode ? openLiveFix : undefined}
                        sourceSize={liveSourceSize}
                        panelRef={compactShelf ? videoRef : cameraPanelRef}
                        focusedRow={shelfMode ? activeRowFocus : null}
                        fit={shelfMode ? 'contain' : 'cover'}
                        showLabels={!shelfMode || showSpineLabels}
                        onFocusRow={shelfMode && !liveHeld && !batchFull && !processing && !isScanning ? focusLiveRow : undefined}
                    />
                )}

                {compactShelf && (latestRead || selected) && (
                    <div className={s.liveHint}>{liveHeld ? 'Paused · Tap a spine to inspect' :
                        !selected && visibleRows.length === 1 && !coverage.pending && !coverage.unreadable && !coverage.clipped && !confirming
                            ? 'Tap a spine to inspect or pan slowly' : getSimpleHint()}</div>
                )}
                {!shelfWorkspace && liveAdds.length > 0 && (
                    <div className={s.liveAddBanner} role="status" aria-live="polite" data-testid="live-auto-add-banner">
                        <div>
                            <strong>Added {liveAdds[0].title}</strong>
                            <p>{liveAdds.length === 1 ? 'Undo if this was a mistake.' : `${liveAdds.length} books added from the live camera.`}</p>
                        </div>
                        <button
                            type="button"
                            className={s.liveAddUndo}
                            onClick={() => undoLiveAdd(liveAdds[0])}
                        >
                            Undo
                        </button>
                    </div>
                )}

                {/* Viewfinder overlay */}
                <div className={`${s.viewfinderOverlay} ${(shelfMode || (autoScan && liveTracks.length > 0)) && !cameraError ? s.shelfViewfinder : ''}`} role="img" aria-label={readingPhoto ? 'Shelf photo' : cameraError ? 'Camera unavailable' : 'Camera viewfinder'}>
                    {cameraError ? (
                        <p className={s.cameraUnavailable} role="status">
                            <CameraOff size={30} aria-hidden="true" />
                            {cameraError}
                        </p>
                    ) : (
                        <>
                            {(!shelfMode && (!liveLookEnabled || liveTracks.length === 0)) && (
                                <div className={s.barcodeGuide} aria-hidden="true">
                                    <div className={`${s.guideCorner} ${s.guideTopLeft}`} />
                                    <div className={`${s.guideCorner} ${s.guideTopRight}`} />
                                    <div className={`${s.guideCorner} ${s.guideBottomLeft}`} />
                                    <div className={`${s.guideCorner} ${s.guideBottomRight}`} />
                                    {cameraReady && <div className={s.scanLine} />}
                                </div>
                            )}
                            {!compactShelf && <p className={`${s.guideHint} ${liveQualityHint === 'ready' ? s.guideHintReady : (liveQualityHint === 'blurry' || liveQualityHint === 'dark' || liveQualityHint === 'blurry-dark') ? s.guideHintBlurry : ''}`} id="viewfinder-hint" aria-live="polite" aria-atomic="true">
                                {readingPhoto ? 'Reading photo…' : cameraReady ? getSimpleHint() : 'Starting camera…'}
                            </p>}
                        </>
                    )}
                </div>

                {/* Auto-detect badge */}
                {continuousActiveRef.current && !processing && !shelfMode && liveTracks.length === 0 && (
                    <div className={s.autoDetectBadge}>
                        <Zap size={10} />
                        Auto-Detect Active
                    </div>
                )}

                {SCANNER_DEBUG_ENABLED && (
                    <DebugPanel
                        logs={debugLogs}
                        telemetry={liveTelemetry}
                        show={showDebug}
                        onToggle={() => setShowDebug(prev => !prev)}
                    />
                )}
            </div>

            {!shelfMode && liveLookEnabled && cameraReady && !cameraError && (
                <LiveSessionReviewTray
                    added={liveAdds}
                    review={liveReviewTracks}
                    onUndo={(entry) => undoLiveAdd(entry)}
                    onOpen={(entry) => onViewLibrary?.(entry.isbn)}
                    onPickMatch={openLiveFix}
                />
            )}

        </div>

            {liveFix && (
                <LiveSpineFixSheet
                    track={liveFix.track}
                    previewUrl={liveFix.previewUrl}
                    alreadyAdded={Boolean(liveFix.track.added || liveAdds.some((entry) => entry.trackId === liveFix.track.trackId || (entry.recognitionKey && entry.recognitionKey === liveFix.track.recognitionKey)))}
                    onClose={() => setLiveFix(null)}
                    onConfirm={confirmLiveFix}
                />
            )}
      </>
    );
};

export default Scanner;
