import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { useCameraStream } from '../useCameraStream.ts';

const originalMedia = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const originalSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext');

function setSecure(value: boolean) {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value });
}

function makeTrack() {
    const listeners = new Set<(event: Event) => void>();
    return {
        kind: 'video' as const,
        readyState: 'live' as MediaStreamTrackState,
        stop: vi.fn(function stop(this: { readyState: MediaStreamTrackState }) {
            this.readyState = 'ended';
        }),
        getSettings: () => ({ width: 1280, height: 720, facingMode: 'environment' }),
        getCapabilities: () => ({}),
        applyConstraints: vi.fn().mockResolvedValue(undefined),
        addEventListener: (type: string, fn: (event: Event) => void) => {
            if (type === 'ended') listeners.add(fn);
        },
        removeEventListener: (type: string, fn: (event: Event) => void) => {
            if (type === 'ended') listeners.delete(fn);
        },
        dispatchEnded() {
            this.readyState = 'ended';
            for (const fn of listeners) fn(new Event('ended'));
        },
    };
}

function makeStream(count = 1) {
    const tracks = Array.from({ length: count }, () => makeTrack());
    return {
        getVideoTracks: () => tracks,
        getAudioTracks: () => [],
        getTracks: () => tracks,
    };
}

function install(getUserMedia: ReturnType<typeof vi.fn>) {
    setSecure(true);
    Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
    });
}

function Preview({ facing = 'environment' as const, enabled = true }) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const camera = useCameraStream(videoRef, facing, enabled);
    return (
        <div>
            <video ref={videoRef} data-testid="preview" />
            <p data-testid="state">{camera.ready ? 'ready' : 'idle'}</p>
            <p data-testid="error">{camera.error ?? ''}</p>
            <button type="button" onClick={camera.retry}>Try camera again</button>
        </div>
    );
}

afterEach(() => {
    if (originalMedia) Object.defineProperty(navigator, 'mediaDevices', originalMedia);
    if (originalSecure) Object.defineProperty(window, 'isSecureContext', originalSecure);
    vi.restoreAllMocks();
});

describe('useCameraStream', () => {
    it('plays a muted inline preview when the camera opens', async () => {
        const getUserMedia = vi.fn(async () => makeStream());
        install(getUserMedia);
        vi.spyOn(HTMLVideoElement.prototype, 'play').mockImplementation(() => Promise.resolve());

        render(<Preview />);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('ready'));
        const video = screen.getByTestId('preview') as HTMLVideoElement;
        expect(video.muted).toBe(true);
        expect(video).toHaveAttribute('playsinline', 'true');
        expect(video).toHaveAttribute('webkit-playsinline', 'true');
        expect(video).toHaveAttribute('autoplay');
        expect(getUserMedia).toHaveBeenCalledTimes(1);
    });

    it('stays up when permission is denied and only prompts again from retry', async () => {
        const getUserMedia = vi.fn().mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
        install(getUserMedia);

        render(<Preview />);
        await waitFor(() => {
            expect(screen.getByTestId('error')).toHaveTextContent(/camera access is blocked/i);
        });
        expect(screen.getByTestId('state')).toHaveTextContent('idle');

        document.dispatchEvent(new Event('visibilitychange'));
        await act(async () => { await Promise.resolve(); });
        expect(getUserMedia).toHaveBeenCalledTimes(1);

        getUserMedia.mockResolvedValueOnce(makeStream());
        fireEvent.click(screen.getByRole('button', { name: /try camera again/i }));
        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    });

    it('shows a no-camera message when getUserMedia is missing or returns no video device', async () => {
        setSecure(true);
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
        const first = render(<Preview />);
        await waitFor(() => {
            expect(screen.getByTestId('error')).toHaveTextContent(/can.t open the camera/i);
        });
        first.unmount();

        const getUserMedia = vi.fn(async () => makeStream(0));
        install(getUserMedia);
        render(<Preview />);
        await waitFor(() => {
            expect(screen.getByTestId('error')).toHaveTextContent(/no camera was found/i);
        });
    });

    it('stops tracks on leave and opens a new stream when the page is restored', async () => {
        const getUserMedia = vi.fn(async () => makeStream());
        install(getUserMedia);
        vi.spyOn(HTMLVideoElement.prototype, 'play').mockImplementation(() => Promise.resolve());

        const view = render(<Preview />);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('ready'));
        const first = await getUserMedia.mock.results[0].value;
        view.unmount();
        expect(first.getTracks()[0].stop).toHaveBeenCalled();

        render(<Preview />);
        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));

        const event = new Event('pageshow');
        Object.defineProperty(event, 'persisted', { value: true });
        act(() => { window.dispatchEvent(event); });
        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3));
    });

    it('reopens a camera iOS ended in the background, and leaves a live one alone', async () => {
        const getUserMedia = vi.fn(async () => makeStream());
        install(getUserMedia);
        vi.spyOn(HTMLVideoElement.prototype, 'play').mockImplementation(() => Promise.resolve());
        render(<Preview />);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('ready'));

        document.dispatchEvent(new Event('visibilitychange'));
        await act(async () => { await Promise.resolve(); });
        expect(getUserMedia).toHaveBeenCalledTimes(1);

        const current = await getUserMedia.mock.results[0].value;
        current.getVideoTracks()[0].readyState = 'ended';
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    });

    it('stops the camera when the page leaves while playback is still pending', async () => {
        let settlePlay: (() => void) | undefined;
        const getUserMedia = vi.fn(async () => makeStream());
        install(getUserMedia);
        vi.spyOn(HTMLVideoElement.prototype, 'play').mockImplementation(
            () => new Promise<void>((resolve) => { settlePlay = resolve; }),
        );

        const view = render(<Preview />);
        await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
        const stream = await getUserMedia.mock.results[0].value;
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByTestId('state')).toHaveTextContent('idle');

        view.unmount();
        expect(stream.getTracks()[0].stop).toHaveBeenCalled();

        settlePlay?.();
        await act(async () => { await Promise.resolve(); });
        expect(stream.getTracks()[0].stop).toHaveBeenCalledTimes(1);
    });

    it('does not throw when autoplay is rejected', async () => {
        const getUserMedia = vi.fn(async () => makeStream());
        install(getUserMedia);
        vi.spyOn(HTMLVideoElement.prototype, 'play').mockImplementation(() => Promise.reject(new Error('autoplay blocked')));

        render(<Preview />);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('ready'));
        expect(screen.getByTestId('error')).toHaveTextContent('');
    });
});
