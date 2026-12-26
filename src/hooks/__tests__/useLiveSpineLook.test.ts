import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLiveSpineLook } from '../useLiveSpineLook.ts';
import { LIVE_OCR_INTERVAL_MS } from '../../shelf/liveSpineLook.ts';

vi.mock('../../shelf/liveSpineLook.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shelf/liveSpineLook.ts')>();
  return {
    ...actual,
    readVideoAnalysisFrame: () => ({
      image: { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) },
      sourceWidth: 100, sourceHeight: 100,
    }),
    detectLiveSpineRegions: () => [{ id: 'spine-1', x: 10, y: 10, width: 20, height: 80, confidence: 0.9 }],
    cropVideoSpineToDataUrl: () => 'data:image/png;base64,crop',
  };
});

afterEach(() => { vi.useRealTimers(); });

describe('useLiveSpineLook', () => {
  it('reads a stable borderline ISBN again, auto-adds only after improvement, then stops', async () => {
    vi.useFakeTimers();
    const text = 'Kindred\nby Octavia Butler\nISBN 9780807083697';
    // Parsed text confidence is 0.95; these OCR confidences combine to 0.73 then 0.78.
    const runOcr = vi.fn()
      .mockResolvedValueOnce({ text, confidence: 51 })
      .mockResolvedValueOnce({ text, confidence: 51 })
      .mockResolvedValue({ text, confidence: 61 });
    const onAutoAdd = vi.fn().mockResolvedValue('added');
    const onReviewCandidate = vi.fn();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef,
      runOcr, onAutoAdd, onReviewCandidate,
    }));

    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(2);
    expect(result.current.tracks[0]).toMatchObject({ stableReads: 2, added: false });
    expect(result.current.tracks[0].readConfidence).toBeCloseTo(0.73);
    expect(onAutoAdd).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(3);
    expect(onAutoAdd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ isbn: '9780807083697' }));
    expect(result.current.tracks[0].added).toBe(true);
    expect(onReviewCandidate).toHaveBeenCalledTimes(3);

    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(3);
    expect(onAutoAdd).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('retries a fresh confirmed ISBN after a transient Auto-add rejection', async () => {
    vi.useFakeTimers();
    const text = 'Kindred\nby Octavia Butler\nISBN 9780807083697';
    const runOcr = vi.fn().mockResolvedValue({ text, confidence: 61 });
    const onAutoAdd = vi.fn()
      .mockRejectedValueOnce(new Error('Temporary write failure'))
      .mockResolvedValue('added');
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onAutoAdd,
    }));

    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(onAutoAdd).toHaveBeenCalledTimes(1);
    expect(result.current.tracks[0]).toMatchObject({ added: false, skippedDuplicate: false, stableReads: 2 });

    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(3);
    expect(onAutoAdd).toHaveBeenCalledTimes(2);
    expect(result.current.tracks[0].added).toBe(true);

    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(3);
    expect(onAutoAdd).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('rests a confirmed ISBN in Shelf mode and never performs an Auto-add', async () => {
    vi.useFakeTimers();
    const text = 'Kindred\nby Octavia Butler\nISBN 9780807083697';
    const runOcr = vi.fn().mockResolvedValue({ text, confidence: 61 });
    const onReviewCandidate = vi.fn();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onReviewCandidate,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(4 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(2);
    expect(onReviewCandidate).toHaveBeenCalledTimes(2);
    expect(result.current.tracks[0]).toMatchObject({ added: false, skippedDuplicate: false, stableReads: 2 });
    unmount();
  });

});
