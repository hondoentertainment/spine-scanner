import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    CAMERA_MESSAGES,
    attachCameraPreview,
    cameraErrorDetail,
    getCameraSupport,
    prepareVideoElement,
    releaseCameraStream,
    requestCameraStream,
    toCameraError,
} from '../cameraStream.ts';

const originalMedia = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const originalSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext');

function setMedia(value: unknown) {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value });
}

function setSecure(value: boolean) {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value });
}

function track(readyState: MediaStreamTrackState = 'live') {
    return {
        kind: 'video' as const,
        readyState,
        stop: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    };
}

function streamWith(tracks: ReturnType<typeof track>[]) {
    return {
        getVideoTracks: () => tracks,
        getAudioTracks: () => [],
        getTracks: () => tracks,
    };
}

afterEach(() => {
    if (originalMedia) Object.defineProperty(navigator, 'mediaDevices', originalMedia);
    else setMedia(undefined);
    if (originalSecure) Object.defineProperty(window, 'isSecureContext', originalSecure);
    vi.restoreAllMocks();
});

describe('getCameraSupport', () => {
    it('reports an insecure page before it touches getUserMedia', () => {
        const getUserMedia = vi.fn();
        setSecure(false);
        setMedia({ getUserMedia });
        expect(getCameraSupport()).toBe('insecure');
        expect(getUserMedia).not.toHaveBeenCalled();
    });

    it('reports a missing API when mediaDevices or getUserMedia is absent', () => {
        setSecure(true);
        setMedia(undefined);
        expect(getCameraSupport()).toBe('missing');
        setMedia({});
        expect(getCameraSupport()).toBe('missing');
    });

    it('reports ok when getUserMedia is a function on a secure page', () => {
        setSecure(true);
        setMedia({ getUserMedia: vi.fn() });
        expect(getCameraSupport()).toBe('ok');
    });
});

describe('toCameraError', () => {
    it('classifies permission denial, a missing camera, and a busy camera', () => {
        expect(toCameraError(new DOMException('nope', 'NotAllowedError')).kind).toBe('denied');
        expect(toCameraError(new Error('Permission denied')).message).toBe(CAMERA_MESSAGES.denied);
        expect(toCameraError(new DOMException('Requested device not found', 'NotFoundError')).kind).toBe('not-found');
        expect(toCameraError(new DOMException('bad constraints', 'OverconstrainedError')).kind).toBe('not-found');
        expect(toCameraError(new Error('Could not start video source')).kind).toBe('busy');
        expect(toCameraError(new TypeError("Cannot read properties of undefined (reading 'getUserMedia')")).kind).toBe('missing');
    });

    it('classifies SecurityError from the page context', () => {
        setSecure(false);
        expect(toCameraError(new DOMException('blocked', 'SecurityError')).kind).toBe('insecure');
        setSecure(true);
        expect(toCameraError(new DOMException('permissions policy', 'SecurityError')).kind).toBe('denied');
    });

    it('keeps the browser message for the log', () => {
        const err = toCameraError(new Error('Device not found'));
        expect(err.message).toBe(CAMERA_MESSAGES['not-found']);
        expect(cameraErrorDetail(err)).toBe('Device not found');
    });
});

describe('requestCameraStream', () => {
    it('does not call getUserMedia when the API is missing or the page is insecure', async () => {
        const getUserMedia = vi.fn();
        setSecure(true);
        setMedia(undefined);
        await expect(requestCameraStream('environment')).rejects.toMatchObject({ kind: 'missing' });

        setSecure(false);
        setMedia({ getUserMedia });
        await expect(requestCameraStream('environment')).rejects.toMatchObject({ kind: 'insecure' });
        expect(getUserMedia).not.toHaveBeenCalled();
    });

    it('does not retry after the permission prompt is denied', async () => {
        const getUserMedia = vi.fn().mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
        setSecure(true);
        setMedia({ getUserMedia });
        await expect(requestCameraStream('environment')).rejects.toMatchObject({ kind: 'denied' });
        expect(getUserMedia).toHaveBeenCalledTimes(1);
    });

    it('catches a synchronous getUserMedia throw', async () => {
        const getUserMedia = vi.fn(() => {
            throw new TypeError("Cannot read properties of undefined (reading 'getUserMedia')");
        });
        setSecure(true);
        setMedia({ getUserMedia });
        await expect(requestCameraStream('user')).rejects.toMatchObject({ kind: 'missing' });
    });

    it('loosens constraints after an overconstrained camera, and asks for ideal HD without a hard minimum', async () => {
        const live = track();
        const getUserMedia = vi.fn()
            .mockRejectedValueOnce(new DOMException('Overconstrained', 'OverconstrainedError'))
            .mockResolvedValueOnce(streamWith([live]));
        setSecure(true);
        setMedia({ getUserMedia });

        const stream = await requestCameraStream('environment');
        expect(stream.getVideoTracks()).toEqual([live]);
        expect(getUserMedia.mock.calls[0][0]).toEqual({
            audio: false,
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        expect(getUserMedia.mock.calls[1][0].video).toEqual({ facingMode: 'environment' });
        expect(JSON.stringify(getUserMedia.mock.calls)).not.toContain('focusMode');
        expect(JSON.stringify(getUserMedia.mock.calls)).not.toContain('"min"');
    });

    it('stops a stream that has no video track and reports no camera', async () => {
        const stopped = { stop: vi.fn() };
        const empty = {
            getVideoTracks: () => [],
            getAudioTracks: () => [stopped],
            getTracks: () => [stopped],
        };
        const getUserMedia = vi.fn().mockResolvedValue(empty);
        setSecure(true);
        setMedia({ getUserMedia });

        await expect(requestCameraStream('environment')).rejects.toMatchObject({ kind: 'not-found' });
        expect(stopped.stop).toHaveBeenCalled();
    });
});

describe('preview element', () => {
    it('mutes, marks playsinline, and swallows a rejected autoplay', async () => {
        const video = document.createElement('video');
        video.play = () => Promise.reject(new Error('NotAllowedError'));
        prepareVideoElement(video);
        await attachCameraPreview(video, streamWith([track()]) as unknown as MediaStream);

        expect(video.muted).toBe(true);
        expect(video.autoplay).toBe(true);
        expect(video.playsInline).toBe(true);
        expect(video.getAttribute('playsinline')).toBe('true');
        expect(video.getAttribute('webkit-playsinline')).toBe('true');
    });

    it('releases tracks and clears the element without throwing', () => {
        const video = document.createElement('video');
        const live = track();
        const stream = streamWith([live]);
        expect(() => releaseCameraStream(stream as unknown as MediaStream, video)).not.toThrow();
        expect(live.stop).toHaveBeenCalled();
        expect(() => releaseCameraStream(null, null)).not.toThrow();
    });
});
