import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
    attachCameraPreview,
    cameraErrorDetail,
    prepareVideoElement,
    releaseCameraStream,
    requestCameraStream,
    toCameraError,
    type CameraFacing,
} from '../lib/cameraStream.ts';

export interface CameraStreamState {
    ready: boolean;
    error: string | null;
    /** Browser-facing detail for the scanner log. The on-screen message is `error`. */
    rawError: string | null;
    stream: MediaStream | null;
    /** Ask again. This is what shows the permission prompt after a denial. */
    retry: () => void;
}

/**
 * Open the camera for a preview element, and shut it down on leave.
 * Failures stay in `error`. Nothing here throws to React.
 * Coming back to the page (bfcache restore, or a track iOS ended in the
 * background) requests a fresh stream. A denial is not asked again until
 * `retry`, so switching tabs does not loop the permission prompt.
 */
export function useCameraStream(
    videoRef: RefObject<HTMLVideoElement | null>,
    facingMode: CameraFacing,
    enabled = true,
): CameraStreamState {
    const [ready, setReady] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [rawError, setRawError] = useState<string | null>(null);
    const [stream, setStream] = useState<MediaStream | null>(null);
    const [attempt, setAttempt] = useState(0);
    const streamRef = useRef<MediaStream | null>(null);
    const detachEndedRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        const stopCurrent = () => {
            detachEndedRef.current?.();
            detachEndedRef.current = null;
            releaseCameraStream(streamRef.current, videoRef.current);
            streamRef.current = null;
        };

        if (!enabled) {
            stopCurrent();
            setReady(false);
            setStream(null);
            return;
        }

        let cancelled = false;
        let requestId = 0;

        const fail = (err: unknown) => {
            if (cancelled) return;
            const classified = toCameraError(err);
            setReady(false);
            setStream(null);
            setError(classified.message);
            setRawError(cameraErrorDetail(err));
        };

        const open = async () => {
            const id = ++requestId;
            setReady(false);
            setError(null);
            setRawError(null);
            stopCurrent();
            setStream(null);
            try {
                const next = await requestCameraStream(facingMode);
                if (cancelled || id !== requestId) {
                    releaseCameraStream(next);
                    return;
                }
                // Own the stream before playback. video.play() can stay pending
                // on iOS, and leaving the page clears the video element. Cleanup
                // can only stop a stream it can see.
                streamRef.current = next;
                const video = videoRef.current;
                if (video) {
                    prepareVideoElement(video);
                    await attachCameraPreview(video, next);
                }
                if (cancelled || id !== requestId || streamRef.current !== next) {
                    if (streamRef.current === next) {
                        releaseCameraStream(next, videoRef.current);
                        streamRef.current = null;
                    }
                    return;
                }
                const track = typeof next.getVideoTracks === 'function' ? next.getVideoTracks()[0] : undefined;
                if (!track || track.readyState === 'ended') {
                    releaseCameraStream(next, videoRef.current);
                    streamRef.current = null;
                    fail(new Error('No video device'));
                    return;
                }
                const onEnded = () => {
                    if (!cancelled && id === requestId) void open();
                };
                track.addEventListener('ended', onEnded);
                detachEndedRef.current = () => track.removeEventListener('ended', onEnded);
                streamRef.current = next;
                setStream(next);
                setReady(true);
                setError(null);
                setRawError(null);
            } catch (err) {
                if (cancelled || id !== requestId) return;
                fail(err);
            }
        };

        const onVisible = () => {
            if (document.visibilityState !== 'visible') return;
            const current = streamRef.current;
            if (!current) return;
            let live = false;
            try {
                live = current.getVideoTracks().some((track) => track.readyState === 'live');
            } catch {
                /* treat a broken stream as ended */
            }
            if (!live) void open();
        };

        const onPageShow = (event: Event) => {
            const persisted = 'persisted' in event && Boolean((event as PageTransitionEvent).persisted);
            if (persisted) void open();
        };

        void open();
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('pageshow', onPageShow);

        return () => {
            cancelled = true;
            requestId += 1;
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('pageshow', onPageShow);
            stopCurrent();
        };
    }, [attempt, enabled, facingMode, videoRef]);

    const retry = useCallback(() => setAttempt((n) => n + 1), []);

    return { ready, error, rawError, stream, retry };
}
