import { describe, expect, it, vi } from 'vitest';
import { detectSpineRegions } from '../detectSpines.ts';
import {
  boxIoU,
  cropVideoSpineToDataUrl,
  detectLiveSpineRegions,
  focusedTrackAnchors,
  mapCoverBox,
  scaleRegionsToSource,
  smoothBox,
  updateLiveTracks,
  type LiveSpineTrack,
} from '../liveSpineLook.ts';
import { fillRect, shelfRowImage, solidImage } from './imageFixture.ts';

describe('live spine outlines', () => {
  it('detects the same spines the captured-photo shelf scan finds', () => {
    const image = shelfRowImage();
    expect(detectLiveSpineRegions(image).map((region) => region.x)).toEqual(
      detectSpineRegions(image).map((region) => region.x),
    );
    expect(detectLiveSpineRegions(image)).toHaveLength(3);
  });

  it('returns no outlines for a blank live frame', () => {
    expect(detectLiveSpineRegions(solidImage(200, 80, [250, 250, 250]))).toEqual([]);
  });

  it('keeps a track on the same spine as the camera shifts', () => {
    const first = detectLiveSpineRegions(shelfRowImage());
    const nextTrackNumber = { current: 0 };
    const started = updateLiveTracks([], first, nextTrackNumber);
    expect(started).toHaveLength(3);

    const shiftedImage = solidImage(320, 100, [245, 245, 245]);
    fillRect(shiftedImage, 18, 8, 70, 84, [170, 42, 42]);
    fillRect(shiftedImage, 94, 8, 70, 84, [36, 72, 168]);
    fillRect(shiftedImage, 170, 8, 70, 84, [36, 130, 72]);
    const shifted = detectLiveSpineRegions(shiftedImage);
    const tracked = updateLiveTracks(started, shifted, nextTrackNumber);

    expect(tracked.map((track) => track.trackId)).toEqual(started.map((track) => track.trackId));
    expect(tracked[0].box.x).toBeGreaterThan(started[0].box.x);
    expect(tracked[0].hits).toBe(2);
  });

  it('does not carry recognized titles onto different books while panning', () => {
    const first = solidImage(240, 160, [245, 245, 245]);
    fillRect(first, 20, 10, 40, 140, [170, 42, 42]);
    const next = solidImage(240, 160, [245, 245, 245]);
    fillRect(next, 20, 10, 40, 140, [15, 140, 210]);
    const counter = { current: 0 };
    const [original] = updateLiveTracks([], detectLiveSpineRegions(first), counter);
    const old = { ...original, title: 'Kindred', stableReads: 2, recognitionKey: 'title:kindred|' };
    const active = updateLiveTracks([old], detectLiveSpineRegions(next), counter).find((track) => track.misses === 0);
    expect(active).toMatchObject({ title: '', stableReads: 0, observedBox: { x: 20, y: 10, width: 40, height: 140 } });
    expect(active?.trackId).not.toBe(old.trackId);
  });

  it('crops upright and in both rotated directions', () => {
    const rotate = vi.fn();
    const drawImage = vi.fn();
    const ctx = { translate: vi.fn(), rotate, drawImage } as unknown as CanvasRenderingContext2D;
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const data = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,test');
    try {
      const video = document.createElement('video');
      const box = { x: 10, y: 20, width: 20, height: 80 };
      for (const orientation of ['clockwise', 'counterclockwise', 'upright'] as const) {
        expect(cropVideoSpineToDataUrl(video, box, orientation)).toBe('data:image/png;base64,test');
      }
      expect(rotate.mock.calls.map(([radians]) => radians)).toEqual([Math.PI / 2, -Math.PI / 2]);
      expect(drawImage).toHaveBeenCalledTimes(3);
    } finally {
      context.mockRestore();
      data.mockRestore();
    }
  });

  it('scales the enhanced crop and writes a lossless image without touching the raw preview', () => {
    const box = { x: 10, y: 20, width: 20, height: 80 };
    const video = document.createElement('video');
    const pixels = solidImage(240, 60, [30, 30, 30]);
    fillRect(pixels, 10, 10, 150, 20, [60, 60, 60]);
    const drawImage = vi.fn();
    const putImageData = vi.fn();
    const getImageData = vi.fn(() => ({ data: pixels.data }));
    const ctx = { translate: vi.fn(), rotate: vi.fn(), drawImage, getImageData, putImageData } as unknown as CanvasRenderingContext2D;
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const data = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type) => `data:${type};base64,test`);
    try {
      expect(cropVideoSpineToDataUrl(video, box, 'clockwise')).toBe('data:image/jpeg;base64,test');
      expect(getImageData).not.toHaveBeenCalled();
      expect(cropVideoSpineToDataUrl(video, box, 'clockwise', true)).toBe('data:image/png;base64,test');
      expect(drawImage).toHaveBeenLastCalledWith(video, 10, 20, 20, 80, -30, -120, 60, 240);
      expect(getImageData).toHaveBeenCalledWith(0, 0, 240, 60);
      expect(putImageData).toHaveBeenCalledOnce();
      expect(pixels.data[0]).toBe(255);
    } finally {
      context.mockRestore();
      data.mockRestore();
    }
  });

  it('maps a source box onto an object-fit cover preview', () => {
    const mapped = mapCoverBox(
      { x: 10, y: 10, width: 20, height: 20 },
      { width: 100, height: 100 },
      { width: 200, height: 100 },
    );
    expect(mapped).toEqual({ left: 20, top: -30, width: 40, height: 40 });
  });

  it('scales analysis boxes back to the camera frame', () => {
    const scaled = scaleRegionsToSource(
      [{ id: 'spine-1-1', x: 10, y: 8, width: 70, height: 84, confidence: 0.8 }],
      { width: 320, height: 100 },
      { width: 640, height: 200 },
    );
    expect(scaled[0]).toMatchObject({ x: 20, y: 16, width: 140, height: 168 });
  });

  it('treats overlapping boxes as the same spine', () => {
    expect(boxIoU(
      { x: 10, y: 8, width: 70, height: 84 },
      { x: 16, y: 8, width: 70, height: 84 },
    )).toBeGreaterThan(0.28);
    expect(smoothBox(
      { x: 10, y: 8, width: 70, height: 84 },
      { x: 20, y: 8, width: 70, height: 84 },
      0.5,
    ).x).toBe(15);
  });

  it('drops a track after it stays missing', () => {
    const nextTrackNumber = { current: 0 };
    let tracks: LiveSpineTrack[] = updateLiveTracks([], detectLiveSpineRegions(shelfRowImage()), nextTrackNumber);
    for (let i = 0; i < 5; i++) {
      tracks = updateLiveTracks(tracks, [], nextTrackNumber);
    }
    expect(tracks).toEqual([]);
  });
  it('maps boxes into a letterboxed contain preview without cropping the row', () => {
    expect(mapCoverBox({ x: 0, y: 0, width: 100, height: 100 }, { width: 100, height: 100 }, { width: 200, height: 100 }, 'contain'))
      .toEqual({ left: 50, top: 0, width: 100, height: 100 });
  });

  it('automatically retries an exhausted clipped spine when it becomes fully framed', () => {
    const counter = { current: 0 };
    const region = { id: 'spine', x: 0, y: 10, width: 22, height: 80, confidence: 0.9, clipped: true, appearance: [50, 60, 70] };
    const [previous] = updateLiveTracks([], [region], counter);
    const exhausted = { ...previous, ocrAttempts: 6, lastOcrAt: 10, stableReads: 2 };
    const [next] = updateLiveTracks([exhausted], [{ ...region, x: 2, clipped: false }], counter);
    expect(next).toMatchObject({ trackId: previous.trackId, ocrAttempts: 0, lastOcrAt: 0, stableReads: 0, clipped: false });
  });

  it('preserves fresh reads through edge jitter and cannot refill the budget twice', () => {
    const counter = { current: 0 };
    const region = { id: 'spine', x: 1, y: 10, width: 22, height: 80, confidence: 0.9, clipped: true };
    const [start] = updateLiveTracks([], [region], counter);
    const reframe = (track: LiveSpineTrack) =>
      updateLiveTracks(updateLiveTracks([track], [region], counter), [{ ...region, x: 2, clipped: false }], counter)[0];
    const fresh = reframe({ ...start, ocrAttempts: 1, lastOcrAt: 9, stableReads: 1 });
    expect(fresh).toMatchObject({ ocrAttempts: 1, lastOcrAt: 9, stableReads: 1 });
    const retry = reframe({ ...fresh, ocrAttempts: 6 });
    expect(retry).toMatchObject({ ocrAttempts: 0, stableReads: 0, edgeRetryUsed: true });
    const spent = reframe({ ...retry, ocrAttempts: 6, lastOcrAt: 24 });
    expect(spent).toMatchObject({ ocrAttempts: 6, lastOcrAt: 24, trackId: start.trackId });
  });

  it('abstains when two fresh detections could both be the same resumed anchor', () => {
    const counter = { current: 0 };
    const region = { id: 'spine', x: 10, y: 10, width: 22, height: 80, confidence: 0.9, appearance: [50, 60, 70] };
    const [start] = updateLiveTracks([], [region], counter);
    const anchors = focusedTrackAnchors([{ ...start, hits: 3 }], [start.trackId]);
    expect(anchors).toHaveLength(1);
    const next = updateLiveTracks(anchors, [{ ...region, x: 8 }, { ...region, id: 'other', x: 12 }], counter);
    expect(next.map(track => track.trackId)).toEqual(['live-2', 'live-3']);
  });

});
