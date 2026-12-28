import { describe, expect, it, vi } from 'vitest';
import {
  PULL_SLOP_PX,
  PULL_TRIGGER_PX,
  beginPull,
  canArmPull,
  indicatorLabel,
  isTouchPullDevice,
  movePull,
  pullOffsetForDistance,
  runLibraryPullRefresh,
  shouldCommitRefresh,
  shouldSuppressClick,
  type PullSession,
} from '../pullToRefresh';

const finger = (session: PullSession, dy: number, dx = 0, scrollTop = 0) => movePull(session, {
  x: session.startX + dx,
  y: session.startY + dy,
  scrollTop,
  touchCount: 1,
});

describe('library pull refresh trigger', () => {
  it('syncs the cloud when signed in and does not reload the device copy', async () => {
    const syncCloud = vi.fn(async () => ({ ok: true as const }));
    const reloadLocal = vi.fn(async () => undefined);

    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'success',
      message: 'Library synced',
    });
    expect(syncCloud).toHaveBeenCalledOnce();
    expect(reloadLocal).not.toHaveBeenCalled();
  });

  it('reloads the local list when signed out and does not call cloud sync', async () => {
    const syncCloud = vi.fn(async () => ({ ok: true as const }));
    const reloadLocal = vi.fn(async () => undefined);

    await expect(runLibraryPullRefresh({ signedIn: false, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'success',
      message: 'Library reloaded',
    });
    expect(reloadLocal).toHaveBeenCalledOnce();
    expect(syncCloud).not.toHaveBeenCalled();
  });

  it('reports pending changes as information rather than success or failure', async () => {
    const syncCloud = vi.fn(async () => ({ ok: false as const, reason: 'pending' as const }));
    const reloadLocal = vi.fn(async () => undefined);
    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'info',
      message: 'Library refreshed. New changes are still pending.',
    });
    expect(reloadLocal).not.toHaveBeenCalled();
  });

  it('reports an error when the cloud cannot be reached', async () => {
    const syncCloud = vi.fn(async () => ({ ok: false as const, reason: 'unreachable' as const }));
    const reloadLocal = vi.fn(async () => undefined);

    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'error',
      message: 'Could not refresh the library',
    });
    expect(reloadLocal).not.toHaveBeenCalled();
  });

  it('reports the sync failure when the flush throws or returns failed', async () => {
    const reloadLocal = vi.fn(async () => undefined);
    const thrown = vi.fn(async () => {
      throw new Error('offline');
    });
    const failed = vi.fn(async () => ({ ok: false as const, reason: 'failed' as const }));

    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud: thrown, reloadLocal })).resolves.toEqual({
      tone: 'error',
      message: 'Sync failed. Will retry when online.',
    });
    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud: failed, reloadLocal })).resolves.toEqual({
      tone: 'error',
      message: 'Sync failed. Will retry when online.',
    });
    expect(reloadLocal).not.toHaveBeenCalled();
  });

  it('does not start a second sync while one is already running', async () => {
    const syncCloud = vi.fn(async () => ({ ok: false as const, reason: 'busy' as const }));
    const reloadLocal = vi.fn(async () => undefined);

    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'info',
      message: 'Sync already in progress',
    });
    expect(reloadLocal).not.toHaveBeenCalled();
  });

  it('reloads the device copy if the session ends before the flush', async () => {
    const syncCloud = vi.fn(async () => ({ ok: false as const, reason: 'signed-out' as const }));
    const reloadLocal = vi.fn(async () => undefined);

    await expect(runLibraryPullRefresh({ signedIn: true, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'success',
      message: 'Library reloaded',
    });
    expect(reloadLocal).toHaveBeenCalledOnce();
  });

  it('reports an error when the local library cannot be reloaded', async () => {
    const syncCloud = vi.fn(async () => ({ ok: true as const }));
    const reloadLocal = vi.fn(async () => {
      throw new Error('storage unavailable');
    });

    await expect(runLibraryPullRefresh({ signedIn: false, syncCloud, reloadLocal })).resolves.toEqual({
      tone: 'error',
      message: 'Could not reload the library',
    });
    expect(syncCloud).not.toHaveBeenCalled();
  });
});

describe('pull gesture', () => {
  const startAtTop = () => beginPull({ x: 40, y: 20, scrollTop: 0, touchCount: 1, blocked: false });

  it('arms only at the top of the window, not while the list is scrolled or overscrolling', () => {
    expect(canArmPull(0)).toBe(true);
    expect(canArmPull(0.5)).toBe(true);
    expect(canArmPull(1)).toBe(false);
    expect(canArmPull(240)).toBe(false);
    expect(canArmPull(-12)).toBe(false);
    expect(beginPull({ x: 0, y: 0, scrollTop: 240, touchCount: 1, blocked: false }).armed).toBe(false);
    expect(beginPull({ x: 0, y: 0, scrollTop: -12, touchCount: 1, blocked: false }).armed).toBe(false);
  });

  it('does nothing for a desktop pointer, a second finger, or a blocked target', () => {
    expect(isTouchPullDevice(false)).toBe(false);
    expect(isTouchPullDevice(true)).toBe(true);
    expect(beginPull({ x: 0, y: 0, scrollTop: 0, touchCount: 2, blocked: false }).armed).toBe(false);
    expect(beginPull({ x: 0, y: 0, scrollTop: 0, touchCount: 1, blocked: true }).armed).toBe(false);
  });

  it('leaves upward, horizontal, and short moves to the scroller', () => {
    const session = startAtTop();
    expect(finger(session, -80).preventNativeOverscroll).toBe(false);
    expect(finger(session, 20, 80).preventNativeOverscroll).toBe(false);
    expect(finger(session, PULL_SLOP_PX - 1).preventNativeOverscroll).toBe(false);
    expect(shouldCommitRefresh(finger(session, PULL_TRIGGER_PX - 1).session)).toBe(false);
  });

  it('shows a pull and asks to contain native overscroll only while dragging down at the top', () => {
    const moved = finger(startAtTop(), 48);
    expect(moved.preventNativeOverscroll).toBe(true);
    expect(moved.session.lock).toBe('pull');
    expect(moved.session.offset).toBe(pullOffsetForDistance(48));
    expect(indicatorLabel('pulling')).toBe('Pull to refresh');
    expect(shouldCommitRefresh(moved.session)).toBe(false);
    expect(shouldSuppressClick(moved.session)).toBe(true);
  });

  it('commits a refresh once the pull passes the threshold', () => {
    const moved = finger(startAtTop(), PULL_TRIGGER_PX);
    expect(moved.preventNativeOverscroll).toBe(true);
    expect(shouldCommitRefresh(moved.session)).toBe(true);
    expect(indicatorLabel('ready')).toBe('Release to refresh');
    expect(moved.session.offset).toBeLessThanOrEqual(96);
  });

  it('drops the pull if the virtualizer scrolls or the gesture reverses', () => {
    const pulling = finger(startAtTop(), 50).session;
    expect(finger(pulling, 50, 0, 30).preventNativeOverscroll).toBe(false);
    expect(finger(pulling, 50, 0, 30).session.lock).toBe('scroll');
    const reversed = finger(pulling, -4);
    expect(reversed.preventNativeOverscroll).toBe(false);
    expect(shouldCommitRefresh(reversed.session)).toBe(false);
  });

  it('does not turn a scroll into a pull partway through the same gesture', () => {
    const scrolling = finger(startAtTop(), -40).session;
    const later = finger(scrolling, 120);
    expect(later.preventNativeOverscroll).toBe(false);
    expect(shouldCommitRefresh(later.session)).toBe(false);
  });

  it('stops containing overscroll when a second finger joins', () => {
    const pulling = finger(startAtTop(), 80).session;
    const pinch = movePull(pulling, { x: 40, y: 100, scrollTop: 0, touchCount: 2 });
    expect(pinch.preventNativeOverscroll).toBe(false);
    expect(shouldCommitRefresh(pinch.session)).toBe(false);
  });
});
