import { describe, expect, it } from 'vitest';
import {
  applyLiveRecognition,
  isReadyToAutoAdd,
  LiveAddGuard,
  pickNextLiveOcrTrack,
  readLiveRecognition,
  recognitionKey,
  titleAuthorExists,
} from '../liveAutoAdd.ts';
import { detectLiveSpineRegions, updateLiveTracks, type LiveSpineTrack } from '../liveSpineLook.ts';
import { shelfRowImage } from './imageFixture.ts';

const seedTrack = (): LiveSpineTrack => {
  const nextTrackNumber = { current: 0 };
  const [track] = updateLiveTracks([], detectLiveSpineRegions(shelfRowImage()).slice(0, 1), nextTrackNumber);
  return { ...track, hits: 3 };
};

describe('live auto conversion', () => {
  it('reads a confident spine title and ISBN', () => {
    const recognition = readLiveRecognition(
      'The Left Hand of Darkness\nby Ursula K. Le Guin\nISBN 978-0-441-47812-5',
      88,
    );
    expect(recognition.title).toBe('The Left Hand of Darkness');
    expect(recognition.isbn).toBe('9780441478125');
    expect(recognitionKey(recognition)).toBe('isbn:9780441478125');
  });

  it('does not auto-add a low-confidence outline', () => {
    const track = applyLiveRecognition(seedTrack(), {
      title: 'Unknown Title',
      author: 'Unknown Author',
      isbn: '',
      confidence: 0.3,
    });
    expect(isReadyToAutoAdd(track)).toBe(false);
  });

  it('adds a spine only after the recognition is stable and confident', () => {
    let track = seedTrack();
    const recognition = {
      title: 'Kindred',
      author: 'Octavia Butler',
      isbn: '9780807083697',
      confidence: 0.86,
    };
    track = applyLiveRecognition(track, recognition);
    expect(track.stableReads).toBe(1);
    expect(isReadyToAutoAdd(track)).toBe(false);

    track = applyLiveRecognition(track, recognition);
    expect(track.stableReads).toBe(2);
    expect(isReadyToAutoAdd(track)).toBe(true);
  });

  it('does not auto-add a spine the reader undid this session', () => {
    let track = seedTrack();
    const recognition = {
      title: 'Kindred',
      author: 'Octavia Butler',
      isbn: '9780807083697',
      confidence: 0.9,
    };
    track = applyLiveRecognition(applyLiveRecognition(track, recognition), recognition);
    expect(isReadyToAutoAdd(track)).toBe(true);
    expect(isReadyToAutoAdd({ ...track, skippedSession: true })).toBe(false);
  });

  it('does not add the same spine again while it stays in view', () => {
    const guard = new LiveAddGuard();
    const key = recognitionKey({ isbn: '9780807083697', title: 'Kindred', author: 'Octavia Butler' });
    expect(guard.has(key)).toBe(false);
    guard.mark(key);
    expect(guard.has(key)).toBe(true);

    let track = seedTrack();
    const recognition = {
      title: 'Kindred',
      author: 'Octavia Butler',
      isbn: '9780807083697',
      confidence: 0.9,
    };
    track = applyLiveRecognition(applyLiveRecognition(track, recognition), recognition);
    expect(isReadyToAutoAdd(track)).toBe(true);
    expect(guard.has(recognitionKey(track))).toBe(true);

    guard.retain([key]);
    expect(guard.has(key)).toBe(true);
    guard.retain([]);
    expect(guard.has(key)).toBe(false);
  });

  it('does not let an unreadable spine monopolize OCR', () => {
    const unread = { ...seedTrack(), trackId: 'live-unread', detectConfidence: 0.7, lastOcrAt: 0, stableReads: 0 };
    const failed = {
      ...seedTrack(),
      trackId: 'live-failed',
      detectConfidence: 0.95,
      lastOcrAt: 50,
      stableReads: 0,
    };
    const once = {
      ...seedTrack(),
      trackId: 'live-once',
      detectConfidence: 0.8,
      lastOcrAt: 40,
      stableReads: 1,
    };
    expect(pickNextLiveOcrTrack([failed, once, unread])?.trackId).toBe('live-unread');
    expect(pickNextLiveOcrTrack([failed, once])?.trackId).toBe('live-once');
  });

  it('respects an existing library title when the live read has no ISBN', () => {
    expect(titleAuthorExists('Kindred', 'Octavia Butler', [
      { title: 'Kindred', author: 'Octavia E. Butler' },
    ])).toBe(false);
    expect(titleAuthorExists('Kindred', 'Octavia Butler', [
      { title: 'Kindred', author: 'Octavia Butler' },
    ])).toBe(true);
  });
});
