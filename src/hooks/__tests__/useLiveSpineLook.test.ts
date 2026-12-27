import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLiveSpineLook } from '../useLiveSpineLook.ts';
import { collectLiveReviewRow } from '../../shelf/liveAutoAdd.ts';
import type { ShelfReviewItem } from '../../shelf/types.ts';
import { cropVideoSpineToDataUrl, LIVE_DETECT_INTERVAL_MS, LIVE_OCR_INTERVAL_MS, type LiveDetectedRegion } from '../../shelf/liveSpineLook.ts';

const { regions } = vi.hoisted(() => ({
  regions: { sourceWidth: 100, current: [{ id: 'spine-1', x: 10, y: 10, width: 20, height: 80, confidence: 0.9, appearance: [80, 40, 60] }] as LiveDetectedRegion[] },
}));
const firstSpine = { ...regions.current[0] };
const otherSpine = { ...firstSpine, id: 'spine-2', x: 65, confidence: 0.8, appearance: [150, 100, 20] };

vi.mock('../../shelf/liveSpineLook.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shelf/liveSpineLook.ts')>();
  return {
    ...actual,
    readVideoAnalysisFrame: () => ({
      image: { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) },
      sourceWidth: regions.sourceWidth, sourceHeight: 100,
    }),
    detectLiveSpineRegions: () => regions.current,
    cropVideoSpineToDataUrl: vi.fn((_video, _box, _orientation, enhance: boolean) => enhance ? 'data:image/png;base64,enhanced' : 'data:image/png;base64,crop'),
  };
});

afterEach(() => { regions.current = [{ ...firstSpine }]; regions.sourceWidth = 100; vi.useRealTimers(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('useLiveSpineLook', () => {
  it('reports actual OCR activity, preserving the last visible read while other spines are pending or unreadable', async () => {
    vi.useFakeTimers();
    regions.current = [firstSpine, otherSpine];
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    let finish!: (value: { text: string; confidence: number }) => void;
    const runOcr = vi.fn().mockResolvedValueOnce({ text: 'Kindred\nby Octavia Butler', confidence: 95 })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS - 1); });
    expect(result.current).toMatchObject({ activeTrackId: null, latestRead: null });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const read = result.current.latestRead;
    expect(read).toMatchObject({ trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler',
      isbn: '', previewUrl: 'data:image/png;base64,crop', stableReads: 1, confidence: 0.85 });
    expect(result.current.activeTrackId).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(result.current.activeTrackId).toBe('live-2');
    expect(result.current.latestRead).toBe(read);
    await act(async () => { finish({ text: '', confidence: 2 }); });
    expect(result.current.activeTrackId).toBeNull();
    expect(result.current.latestRead).toBe(read);
    regions.current = [otherSpine];
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_DETECT_INTERVAL_MS); });
    expect(result.current.latestRead).toBeNull();
    regions.current = [firstSpine, otherSpine];
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_DETECT_INTERVAL_MS); });
    expect(result.current.latestRead).toBeNull();
    unmount();
  });

  it.each(['pause', 'retry', 'focus', 'hidden', 'stop'])('invalidates activity on %s and ignores late OCR replies', async (change) => {
    vi.useFakeTimers();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    let finish!: (value: { text: string; confidence: number }) => void;
    const runOcr = vi.fn().mockResolvedValueOnce({ text: 'Kindred', confidence: 90 })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const onReviewCandidate = vi.fn();
    const initialProps = { paused: false, enabled: true, focusedRow: 1 };
    const { result, rerender, unmount } = renderHook(props => useLiveSpineLook({
      ...props, cameraReady: true, cameraError: null, videoRef, runOcr, onReviewCandidate, focusedTrackIds: ['live-1'],
    }), { initialProps });
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(result.current).toMatchObject({ activeTrackId: 'live-1', latestRead: { title: 'Kindred' } });
    if (change === 'pause') rerender({ ...initialProps, paused: true });
    if (change === 'stop') rerender({ ...initialProps, enabled: false });
    if (change === 'focus') rerender({ ...initialProps, focusedRow: 2 });
    if (change === 'retry') act(() => result.current.retryUnresolved());
    if (change === 'hidden') {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    }
    expect(result.current).toMatchObject({ activeTrackId: null, latestRead: null });
    await act(async () => { finish({ text: 'ISBN 9780807083697', confidence: 99 }); });
    expect(onReviewCandidate).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ activeTrackId: null, latestRead: null });
    unmount();
  });

  it.each([
    ['ISBN 9780306406157', '9780306406157'],
    ['ISBN 9780306406157 ISBN 9780807083697', '9780807083697'],
  ])(
    'hides disputed metadata from both the latest result and pinned spines on %s', async (text, freshIsbn) => {
      vi.useFakeTimers();
      const video = document.createElement('video');
      Object.defineProperty(video, 'readyState', { value: 4 });
      const videoRef = { current: video };
      const runOcr = vi.fn().mockResolvedValueOnce({ text: 'Kindred\nby Octavia Butler\nISBN 9780807083697', confidence: 99 })
        .mockResolvedValueOnce({ text, confidence: 99 })
        .mockResolvedValueOnce({ text: 'Kindred\nby Octavia Butler', confidence: 95 })
        .mockResolvedValueOnce({ text: 'Verified title\nISBN ' + freshIsbn, confidence: 99 });
      const onReviewCandidate = vi.fn();
      const { result, unmount } = renderHook(() => useLiveSpineLook({
        enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onReviewCandidate,
      }));
      await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
      expect(result.current.latestRead?.isbn).toBe('9780807083697');
      expect(result.current.tracks[0].title).toBe('Kindred');
      await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
      expect(result.current.latestRead).toBeNull();
      const masked = { title: '', author: '', isbn: '', stableReads: 0, readConfidence: 0 };
      expect(result.current.tracks[0]).toMatchObject(masked);
      act(() => result.current.retryUnresolved());
      expect(result.current.tracks[0]).toMatchObject(masked);
      await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
      expect(result.current.latestRead).toBeNull();
      expect(result.current.tracks[0]).toMatchObject(masked);
      expect(onReviewCandidate).toHaveBeenLastCalledWith(expect.objectContaining({ conflictingIsbns: true }));
      await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
      expect(result.current.tracks[0]).toMatchObject({ isbn: freshIsbn, title: 'Verified title' });
      expect(result.current.latestRead).toMatchObject({ isbn: freshIsbn, title: 'Verified title' });
      unmount();
    },
  );

  it('stops indicating OCR as soon as the read finishes, before the automatic library write returns', async () => {
    vi.useFakeTimers();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const runOcr = vi.fn().mockResolvedValue({ text: 'ISBN 9780807083697', confidence: 99 });
    let finishSave!: (value: 'added') => void;
    const onAutoAdd = vi.fn().mockImplementation(() => new Promise(resolve => { finishSave = resolve; }));
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onAutoAdd,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(onAutoAdd).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({ activeTrackId: null, latestRead: { isbn: '9780807083697', stableReads: 2 } });
    await act(async () => { finishSave('added'); });
    unmount();
  });

  it('publishes complementary title and author evidence while awaiting a second actual ISBN read', async () => {
    vi.useFakeTimers();
    const isbn = '9780807083697';
    const runOcr = vi.fn()
      .mockResolvedValueOnce({ text: isbn, confidence: 99 })
      .mockResolvedValueOnce({ text: 'Kindred\nby Octavia Butler', confidence: 99 })
      .mockResolvedValue({ text: isbn, confidence: 99 });
    const onAutoAdd = vi.fn().mockResolvedValue('added');
    let rows: ShelfReviewItem[] = [];
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onAutoAdd,
      onReviewCandidate: candidate => { rows = collectLiveReviewRow(rows, candidate); },
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_OCR_INTERVAL_MS); });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ isbn, title: 'Kindred', author: 'Octavia Butler', decision: 'reject' });
    expect(result.current.tracks[0].stableReads).toBe(1);
    expect(onAutoAdd).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(rows[0]).toMatchObject({ isbn, title: 'Kindred', author: 'Octavia Butler', decision: 'accept' });
    expect(onAutoAdd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ isbn, title: 'Kindred', author: 'Octavia Butler' }));
    unmount();
  });

  it.each(['pause', 'background', 'review'])('reacquires the selected spine after %s and requires new evidence', async (interruption) => {
    vi.useFakeTimers();
    regions.current = [{ ...firstSpine, rowIndex: 2 }, { ...otherSpine, rowIndex: 1 }];
    const runOcr = vi.fn().mockResolvedValue({ text: 'Kindred\nISBN 9780807083697', confidence: 99 });
    const onReviewCandidate = vi.fn();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const focusedTrackIds = ['live-1'];
    const active = { enabled: true, cameraReady: true, paused: false };
    const { result, rerender, unmount } = renderHook(props => useLiveSpineLook({
      ...props, cameraError: null, videoRef, runOcr, onReviewCandidate, focusedRow: 2, focusedTrackIds,
    }), { initialProps: active });
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(result.current.tracks[0]).toMatchObject({ trackId: 'live-1', stableReads: 1, title: 'Kindred' });
    // The camera numbers the same physical row differently after returning.
    regions.current = [{ ...firstSpine, rowIndex: 1 }, { ...otherSpine, rowIndex: 2 }];
    if (interruption === 'background') {
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      visibility.mockReturnValue('visible');
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    } else {
      if (interruption === 'review') {
        rerender({ ...active, enabled: false });
        rerender({ ...active, cameraReady: false });
      } else rerender({ ...active, paused: true });
      rerender(active);
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * LIVE_DETECT_INTERVAL_MS); });
    expect(result.current.tracks[0]).toMatchObject({
      trackId: 'live-1', rowIndex: 1, misses: 0, title: '', isbn: '', recognitionKey: '', ocrAttempts: 0, stableReads: 0,
    });
    expect(result.current.tracks[1].trackId).not.toBe('live-2');
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(onReviewCandidate).toHaveBeenLastCalledWith(expect.objectContaining({ trackId: 'live-1', stableReads: 1 }));
    expect(runOcr.mock.calls.map(call => call[1])).toEqual(['live-live-1', 'live-live-1']);
    unmount();
  });

  it.each(['appearance', 'geometry', 'resolution', 'missing signature'])('does not scan a replacement row after a %s change', async (change) => {
    vi.useFakeTimers();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const focusedTrackIds = ['live-1'];
    const runOcr = vi.fn().mockResolvedValue({ text: 'Kindred', confidence: 90 });
    const { result, rerender, unmount } = renderHook(({ paused }) => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, paused, runOcr, focusedRow: 1, focusedTrackIds,
    }), { initialProps: { paused: false } });
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_DETECT_INTERVAL_MS); });
    rerender({ paused: true });
    if (change === 'resolution') regions.sourceWidth = 101;
    if (change === 'geometry') regions.current = [{ ...firstSpine, x: 18 }];
    if (change === 'appearance') regions.current = [{ ...firstSpine, appearance: [110, 70, 90] }];
    if (change === 'missing signature') regions.current = [{ ...firstSpine, appearance: undefined }];
    rerender({ paused: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * LIVE_OCR_INTERVAL_MS); });
    expect(result.current.tracks[0].trackId).toBe('live-2');
    expect(runOcr).not.toHaveBeenCalled();
    unmount();
  });
  it.each(['moved', 'missed', 'reframed'])('charges a discarded %s read without accepting stale evidence or starving its neighbor', async (change) => {
    vi.useFakeTimers();
    regions.current = [{ ...firstSpine, clipped: change === 'reframed' }, otherSpine];
    const text = 'Kindred\nby Octavia Butler\nISBN 9780807083697';
    let resolveRead!: (value: { text: string; confidence: number }) => void;
    const runOcr = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }))
      .mockResolvedValue({ text, confidence: 90 });
    const onReviewCandidate = vi.fn();
    const onAutoAdd = vi.fn().mockResolvedValue('added');
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef,
      runOcr, onReviewCandidate, onAutoAdd,
    }));

    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr.mock.calls[0][1]).toBe('live-live-1');
    expect(result.current.activeTrackId).toBe('live-1');
    // The shift maintains the same track (IoU > 0.28), but invalidates its crop (IoU < 0.5).
    // A clipped capture remains partial even when the current box is fully in frame.
    regions.current = change === 'missed' ? [otherSpine]
      : [change === 'moved' ? { ...firstSpine, x: 20 } : firstSpine, otherSpine];
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_DETECT_INTERVAL_MS); });
    expect(result.current.activeTrackId).toBeNull();
    // Returning to the same location cannot revive this invalidated request.
    regions.current = [{ ...firstSpine, clipped: change === 'reframed' }, otherSpine];
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_DETECT_INTERVAL_MS); });
    await act(async () => { resolveRead({ text, confidence: 90 }); });
    expect(result.current.latestRead).toBeNull();
    expect(result.current.tracks.find((track) => track.trackId === 'live-1')).toMatchObject({
      ocrAttempts: 1, stableReads: 0, recognitionKey: '',
    });
    expect(result.current.tracks.find((track) => track.trackId === 'live-1')?.lastOcrAt).toBeGreaterThan(0);
    expect(onReviewCandidate).not.toHaveBeenCalled();
    expect(onAutoAdd).not.toHaveBeenCalled();

    // A previously missed spine is visible again before the next OCR tick.
    regions.current = [firstSpine, otherSpine];
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS - 2 * LIVE_DETECT_INTERVAL_MS); });
    expect(runOcr.mock.calls[1][1]).toBe('live-live-2');
    expect(onReviewCandidate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ trackId: 'live-2', stableReads: 1 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr.mock.calls[2][1]).toBe('live-live-1');
    expect(result.current.tracks.find((track) => track.trackId === 'live-1')).toMatchObject({ ocrAttempts: 2, stableReads: 1 });
    expect(onAutoAdd).not.toHaveBeenCalled();
    unmount();
  });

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

  it('uses an enhanced retry after three raw attempts, keeps the raw preview, and still requires fresh ISBN corroboration', async () => {
    vi.useFakeTimers();
    const text = 'Harbor Field Notes\nby Avery North\nISBN 9780306406157';
    const runOcr = vi.fn()
      .mockResolvedValueOnce({ text: '', confidence: 5 })
      .mockResolvedValueOnce({ text: '', confidence: 5 })
      .mockResolvedValueOnce({ text: '', confidence: 5 })
      .mockResolvedValue({ text, confidence: 80 });
    const onReviewCandidate = vi.fn();
    const onAutoAdd = vi.fn().mockResolvedValue('added');
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef,
      runOcr, onReviewCandidate, onAutoAdd,
    }));

    await act(async () => { await vi.advanceTimersByTimeAsync(4 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr.mock.calls.map(([url]) => url)).toEqual([
      'data:image/png;base64,crop', 'data:image/png;base64,crop',
      'data:image/png;base64,crop', 'data:image/png;base64,enhanced',
    ]);
    expect(onAutoAdd).not.toHaveBeenCalled();
    expect(onReviewCandidate).toHaveBeenLastCalledWith(expect.objectContaining({
      isbn: '9780306406157', previewUrl: 'data:image/png;base64,crop', stableReads: 1,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(5);
    expect(onAutoAdd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      isbn: '9780306406157', previewUrl: 'data:image/png;base64,crop',
    }));
    unmount();
  });

  it('keeps retrying enhanced-only ISBNs after transient writes and a raw retry round', async () => {
    vi.useFakeTimers();
    const text = 'Harbor Field Notes\nby Avery North\nISBN 9780306406157';
    const runOcr = vi.fn(async (url: string) => url.endsWith('enhanced')
      ? { text, confidence: 80 } : { text: '', confidence: 0 });
    const onAutoAdd = vi.fn().mockRejectedValueOnce(new Error('temporary'))
      .mockRejectedValueOnce(new Error('temporary again')).mockResolvedValue('added');
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onAutoAdd,
    }));

    await act(async () => { await vi.advanceTimersByTimeAsync(9 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(9);
    expect(onAutoAdd).toHaveBeenCalledTimes(2);
    expect(result.current.tracks[0].added).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(10);
    expect(onAutoAdd).toHaveBeenCalledTimes(3);
    expect(result.current.tracks[0].added).toBe(true);
    unmount();
  });

  it('falls back to the original crop when enhanced canvas output is unavailable', async () => {
    vi.useFakeTimers();
    const crop = vi.mocked(cropVideoSpineToDataUrl);
    crop.mockImplementation((_video, _box, _orientation, enhance) => enhance ? '' : 'data:image/png;base64,crop');
    const runOcr = vi.fn().mockResolvedValue({ text: '', confidence: 0 });
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr,
    }));
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(4 * LIVE_OCR_INTERVAL_MS); });
      expect(crop).toHaveBeenLastCalledWith(video, expect.anything(), expect.anything(), true);
      expect(runOcr).toHaveBeenCalledTimes(4);
      expect(runOcr.mock.calls.every(([url]) => url === 'data:image/png;base64,crop')).toBe(true);
    } finally {
      unmount();
      crop.mockImplementation((_video, _box, _orientation, enhance) => enhance ? 'data:image/png;base64,enhanced' : 'data:image/png;base64,crop');
    }
  });

  it('surfaces an unreadable region when capture or OCR repeatedly fails', async () => {
    vi.useFakeTimers();
    const runOcr = vi.fn().mockRejectedValue(new Error('read failure'));
    const onReviewCandidate = vi.fn();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { result, unmount } = renderHook(() => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, runOcr, onReviewCandidate,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(8 * LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(6);
    expect(onReviewCandidate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ unreadable: true, trackId: 'live-1' }));
    act(() => result.current.retryUnresolved());
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(runOcr).toHaveBeenCalledTimes(7);
    unmount();
  });
  it('drops an in-flight result when paused and resumed, even if the old crop returns', async () => {
    vi.useFakeTimers();
    let resolveRead!: (value: { text: string; confidence: number }) => void;
    const runOcr = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }))
      .mockResolvedValue({ text: 'Kindred\nby Octavia Butler', confidence: 90 });
    const onReviewCandidate = vi.fn();
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    const videoRef = { current: video };
    const { rerender, unmount } = renderHook(({ paused }) => useLiveSpineLook({
      enabled: true, cameraReady: true, cameraError: null, videoRef, paused, runOcr, onReviewCandidate,
    }), { initialProps: { paused: false } });
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    rerender({ paused: true });
    rerender({ paused: false });
    await act(async () => { resolveRead({ text: 'ISBN 9780807083697', confidence: 99 }); });
    expect(onReviewCandidate).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_OCR_INTERVAL_MS); });
    expect(onReviewCandidate).toHaveBeenCalledWith(expect.objectContaining({ trackId: 'live-2', title: 'Kindred' }));
    unmount();
  });

});
