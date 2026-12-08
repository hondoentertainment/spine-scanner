/**
 * Camera startup that never throws to the page.
 *
 * react-webcam's module polyfill assigns `navigator.mediaDevices` when the
 * property is missing. WebKit exposes that as a read-only getter in insecure
 * contexts and when no camera API exists, so importing it crashes /scan.
 * This module only reads the API, and every failure becomes a CameraAccessError.
 */

export type CameraFailureKind = 'missing' | 'insecure' | 'denied' | 'not-found' | 'busy' | 'failed';

export const CAMERA_MESSAGES: Record<CameraFailureKind, string> = {
    missing: 'This browser can\u2019t open the camera. Add a book from a photo or type the ISBN.',
    insecure: 'The camera needs a secure page (https). Add a book from a photo or type the ISBN.',
    denied: 'Camera access is blocked. Allow it in the browser, or add a book from a photo.',
    'not-found': 'No camera was found. Add a book from a photo or type the ISBN.',
    busy: 'The camera is already in use. Close other apps using it, or add a book from a photo.',
    failed: 'The camera didn\u2019t start. Add a book from a photo or type the ISBN.',
};

const IMMEDIATE_FAILURES = new Set<CameraFailureKind>(['missing', 'insecure', 'denied', 'busy']);

export class CameraAccessError extends Error {
    readonly kind: CameraFailureKind;

    constructor(message: string, kind: CameraFailureKind, options?: { cause?: unknown }) {
        super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
        this.name = 'CameraAccessError';
        this.kind = kind;
    }
}

export type CameraFacing = 'environment' | 'user';

function errorName(err: unknown): string {
    if (err && typeof err === 'object' && 'name' in err && typeof (err as { name: unknown }).name === 'string') {
        return (err as { name: string }).name;
    }
    return '';
}

function errorText(err: unknown): string {
    const name = errorName(err);
    const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    return `${name} ${message}`.toLowerCase();
}

/** Map a getUserMedia rejection or throw onto a message the scanner can show. */
export function toCameraError(err: unknown): CameraAccessError {
    if (err instanceof CameraAccessError) return err;
    const name = errorName(err);
    const text = errorText(err);
    const insecureContext = typeof window !== 'undefined' && window.isSecureContext === false;
    let kind: CameraFailureKind = 'failed';

    if (name === 'SecurityError' || text.includes('insecure') || text.includes('secure context')) {
        kind = insecureContext || text.includes('insecure') || text.includes('secure context') ? 'insecure' : 'denied';
    } else if (
        name === 'NotAllowedError'
        || text.includes('notallowed')
        || text.includes('permission')
        || text.includes('denied')
    ) {
        kind = 'denied';
    } else if (
        name === 'NotReadableError'
        || text.includes('notreadable')
        || text.includes('could not start video source')
        || text.includes('in use')
    ) {
        kind = 'busy';
    } else if (
        name === 'NotFoundError'
        || name === 'DevicesNotFoundError'
        || name === 'OverconstrainedError'
        || text.includes('notfound')
        || text.includes('not found')
        || text.includes('no camera')
        || text.includes('no video')
        || text.includes('requested device')
        || text.includes('overconstrained')
    ) {
        kind = 'not-found';
    } else if (
        text.includes('getusermedia')
        || text.includes('not implemented')
        || text.includes('not supported')
        || text.includes('mediadevices')
    ) {
        kind = 'missing';
    }

    return new CameraAccessError(CAMERA_MESSAGES[kind], kind, { cause: err });
}

/** The original browser message, kept for the scanner log. */
export function cameraErrorDetail(err: unknown): string {
    if (err instanceof CameraAccessError && err.cause != null) {
        const cause = err.cause;
        if (cause instanceof Error && cause.message) return cause.message;
        if (typeof cause === 'string' && cause) return cause;
    }
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === 'string' && err) return err;
    return 'Camera failed';
}

export function getCameraSupport(): 'ok' | 'missing' | 'insecure' {
    if (typeof window !== 'undefined' && window.isSecureContext === false) return 'insecure';
    try {
        if (typeof navigator.mediaDevices?.getUserMedia !== 'function') return 'missing';
    } catch {
        return 'missing';
    }
    return 'ok';
}

function safeVideoTracks(stream: MediaStream | null | undefined): MediaStreamTrack[] {
    if (!stream || typeof stream.getVideoTracks !== 'function') return [];
    try {
        return stream.getVideoTracks() ?? [];
    } catch {
        return [];
    }
}

/** Stop every track and detach the preview. Never throws. */
export function releaseCameraStream(stream: MediaStream | null | undefined, video?: HTMLVideoElement | null): void {
    if (video) {
        try { video.pause(); } catch { /* element already gone */ }
        try { video.srcObject = null; } catch { /* srcObject unsupported */ }
    }
    if (!stream || typeof stream.getTracks !== 'function') return;
    let tracks: MediaStreamTrack[] = [];
    try {
        tracks = stream.getTracks() ?? [];
    } catch {
        /* already empty */
    }
    for (const track of tracks) {
        try { track.stop(); } catch { /* already stopped */ }
    }
}

/**
 * iOS Safari only autoplays an inline camera preview when the element is
 * muted and marked playsinline before srcObject is set. Older iOS also
 * reads the webkit-playsinline attribute.
 */
export function prepareVideoElement(video: HTMLVideoElement): void {
    try {
        video.muted = true;
        video.defaultMuted = true;
        video.autoplay = true;
        video.playsInline = true;
        video.controls = false;
        video.setAttribute('muted', '');
        video.setAttribute('autoplay', '');
        video.setAttribute('playsinline', 'true');
        video.setAttribute('webkit-playsinline', 'true');
    } catch { /* attribute update must not take down the page */ }
}

/** Attach a stream and start playback. A rejected play() stays inside this function. */
export async function attachCameraPreview(video: HTMLVideoElement, stream: MediaStream): Promise<void> {
    prepareVideoElement(video);
    try {
        video.srcObject = stream;
    } catch { /* non-MediaStream stand-ins throw in jsdom and some WebKit builds */ }
    try {
        const playing = video.play?.();
        if (playing && typeof playing.then === 'function') {
            await playing.catch(() => undefined);
        }
    } catch { /* play() throws synchronously on some WebKit builds */ }
}

async function callGetUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
    const media = navigator.mediaDevices;
    const getUserMedia = media?.getUserMedia;
    if (typeof getUserMedia !== 'function') {
        throw new CameraAccessError(CAMERA_MESSAGES.missing, 'missing');
    }
    return await getUserMedia.call(media, constraints);
}

/**
 * Ask for a camera. Permission denial, a missing API, and an insecure page
 * fail once. Constraint misses try a looser request before giving up.
 * A stream with no video track is treated as no camera.
 */
export async function requestCameraStream(facingMode: CameraFacing): Promise<MediaStream> {
    const support = getCameraSupport();
    if (support === 'insecure') throw new CameraAccessError(CAMERA_MESSAGES.insecure, 'insecure');
    if (support === 'missing') throw new CameraAccessError(CAMERA_MESSAGES.missing, 'missing');

    const attempts: Array<MediaTrackConstraints | boolean> = [
        { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        { facingMode },
        true,
    ];

    let lastError: CameraAccessError | null = null;
    for (const video of attempts) {
        try {
            const stream = await callGetUserMedia({ audio: false, video });
            if (safeVideoTracks(stream).length === 0) {
                releaseCameraStream(stream);
                lastError = new CameraAccessError(CAMERA_MESSAGES['not-found'], 'not-found');
                continue;
            }
            return stream;
        } catch (err) {
            const classified = toCameraError(err);
            if (IMMEDIATE_FAILURES.has(classified.kind)) throw classified;
            lastError = classified;
        }
    }

    throw lastError ?? new CameraAccessError(CAMERA_MESSAGES.failed, 'failed');
}
