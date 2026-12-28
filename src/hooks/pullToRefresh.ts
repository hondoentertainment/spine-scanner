import type { CloudFlushResult } from './libraryCloudRefresh.ts';

/** Finger travel before a downward move counts as a pull instead of a scroll. */
export const PULL_SLOP_PX = 12;
/** Finger travel that commits a refresh on release. */
export const PULL_TRIGGER_PX = 72;
/** How far the indicator travels. The finger moves farther than this. */
export const PULL_MAX_OFFSET_PX = 96;

export type PullLock = 'undecided' | 'pull' | 'scroll';

export interface PullSession {
  lock: PullLock;
  startX: number;
  startY: number;
  /** Downward finger travel in px. Zero unless this gesture is a pull. */
  distance: number;
  /** Indicator travel, resisted and capped. */
  offset: number;
  armed: boolean;
}

export interface PullMove {
  session: PullSession;
  /**
   * True only for a downward pull that started at the top of the window.
   * Callers may preventDefault then, and only then, so the virtualized list
   * and the browser's native overscroll keep every other move.
   */
  preventNativeOverscroll: boolean;
}

export type PullPhase = 'idle' | 'pulling' | 'ready' | 'refreshing' | 'success' | 'error' | 'info';

export type RefreshFeedback = {
  tone: 'success' | 'error' | 'info';
  message: string;
};

/**
 * Phones and tablets report a coarse primary pointer. A desktop mouse is a
 * fine pointer, including a touchscreen laptop whose primary pointer is the mouse.
 */
export function isTouchPullDevice(coarsePointer: boolean): boolean {
  return coarsePointer;
}

/**
 * The window is the scroll root for `useWindowVirtualizer`. A pull can start
 * only when that root is resting at the top. A negative offset means the
 * browser is already rubber-banding, so the native overscroll keeps the gesture.
 */
export function canArmPull(scrollTop: number): boolean {
  return scrollTop >= 0 && scrollTop <= 0.5;
}

export function pullOffsetForDistance(distance: number): number {
  if (distance <= 0) return 0;
  return Math.min(PULL_MAX_OFFSET_PX, Math.round(distance * 0.55));
}

export function indicatorLabel(phase: PullPhase, detail = ''): string {
  switch (phase) {
    case 'pulling':
      return 'Pull to refresh';
    case 'ready':
      return 'Release to refresh';
    case 'refreshing':
      return 'Refreshing…';
    case 'success':
    case 'error':
    case 'info':
      return detail;
    default:
      return '';
  }
}

export function phaseForPull(distance: number): 'pulling' | 'ready' {
  return distance >= PULL_TRIGGER_PX ? 'ready' : 'pulling';
}

export function beginPull(input: {
  x: number;
  y: number;
  scrollTop: number;
  touchCount: number;
  /** A modal is open, or the touch started in a text field. */
  blocked: boolean;
}): PullSession {
  const armed = input.touchCount === 1 && !input.blocked && canArmPull(input.scrollTop);
  return {
    lock: armed ? 'undecided' : 'scroll',
    startX: input.x,
    startY: input.y,
    distance: 0,
    offset: 0,
    armed,
  };
}

function scrolling(session: PullSession): PullMove {
  return {
    session: { ...session, lock: 'scroll', armed: false, distance: 0, offset: 0 },
    preventNativeOverscroll: false,
  };
}

export function movePull(session: PullSession, input: {
  x: number;
  y: number;
  scrollTop: number;
  touchCount: number;
}): PullMove {
  if (!session.armed || session.lock === 'scroll' || input.touchCount !== 1) {
    return scrolling(session);
  }
  // The virtualizer has scrolled the window, or the browser has started a rubber-band.
  if (!canArmPull(input.scrollTop)) {
    return scrolling(session);
  }

  const dx = input.x - session.startX;
  const dy = input.y - session.startY;

  if (session.lock === 'undecided') {
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < PULL_SLOP_PX && absY < PULL_SLOP_PX) {
      return { session, preventNativeOverscroll: false };
    }
    // Upward and sideways moves belong to the list (and to native overscroll).
    if (dy < PULL_SLOP_PX || absX > dy) {
      return scrolling(session);
    }
  }

  if (dy <= 0) return scrolling(session);

  const next: PullSession = {
    ...session,
    lock: 'pull',
    distance: dy,
    offset: pullOffsetForDistance(dy),
  };
  return { session: next, preventNativeOverscroll: true };
}

/** Release refreshes only after a committed downward pull past the threshold. */
export function shouldCommitRefresh(session: PullSession): boolean {
  return session.armed && session.lock === 'pull' && session.distance >= PULL_TRIGGER_PX;
}

/** A pull that moved past the slop should not also activate the control under the finger. */
export function shouldSuppressClick(session: PullSession): boolean {
  return session.lock === 'pull' && session.distance >= PULL_SLOP_PX;
}

const SYNC_FAILED = 'Sync failed. Will retry when online.';

/**
 * Signed in: the existing cloud flush. Signed out: re-read the on-device library.
 * Neither path runs the other one's work.
 */
export async function runLibraryPullRefresh(input: {
  signedIn: boolean;
  syncCloud: () => Promise<CloudFlushResult>;
  reloadLocal: () => Promise<void>;
}): Promise<RefreshFeedback> {
  if (!input.signedIn) {
    return reloadLocalLibrary(input.reloadLocal);
  }

  let result: CloudFlushResult;
  try {
    result = await input.syncCloud();
  } catch {
    return { tone: 'error', message: SYNC_FAILED };
  }

  if (result.ok) return { tone: 'success', message: 'Library synced' };
  if (result.reason === 'pending') return { tone: 'info', message: 'Library refreshed. New changes are still pending.' };
  if (result.reason === 'busy') return { tone: 'info', message: 'Sync already in progress' };
  if (result.reason === 'failed') return { tone: 'error', message: SYNC_FAILED };
  if (result.reason === 'signed-out') return reloadLocalLibrary(input.reloadLocal);
  return { tone: 'error', message: 'Could not refresh the library' };
}

async function reloadLocalLibrary(reloadLocal: () => Promise<void>): Promise<RefreshFeedback> {
  try {
    await reloadLocal();
    return { tone: 'success', message: 'Library reloaded' };
  } catch {
    return { tone: 'error', message: 'Could not reload the library' };
  }
}
