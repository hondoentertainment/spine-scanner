import { describe, expect, it } from 'vitest';
import { detectSpineRegions } from '../detectSpines.ts';
import {
  boxIoU,
  detectLiveSpineRegions,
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
});
