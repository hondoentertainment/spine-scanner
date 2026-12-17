import { useEffect, useRef, useState } from 'react';
import {
  beginPull,
  indicatorLabel,
  isTouchPullDevice,
  movePull,
  phaseForPull,
  shouldCommitRefresh,
  shouldSuppressClick,
  type PullPhase,
  type PullSession,
  type RefreshFeedback,
} from './pullToRefresh.ts';

export interface PullIndicatorState {
  enabled: boolean;
  phase: PullPhase;
  offset: number;
  label: string;
  reducedMotion: boolean;
}

const IDLE: PullIndicatorState = {
  enabled: false,
  phase: 'idle',
  offset: 0,
  label: '',
  reducedMotion: false,
};

const RESULT_HOLD_MS = 1600;

function mediaMatches(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(query).matches;
}

/** Window scroll position shared with `useWindowVirtualizer`. */
export function readWindowScrollTop(): number {
  const docTop = document.scrollingElement?.scrollTop ?? document.documentElement?.scrollTop ?? 0;
  const winTop = window.scrollY || 0;
  if (winTop > 0.5 || docTop > 0.5) return Math.max(winTop, docTop);
  return Math.min(winTop, docTop);
}

function pullBlocked(target: EventTarget | null): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true;
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

/**
 * Contain overscroll only while a pull is committed, so Chrome does not also
 * reload the page. Cleared on release so the browser's rubber-band and the
 * virtualizer's scroll are unchanged for every other gesture.
 */
function setPullOverscroll(active: boolean): void {
  const value = active ? 'contain' : '';
  document.documentElement.style.overscrollBehaviorY = value;
  document.body.style.overscrollBehaviorY = value;
}

function idleSession(): PullSession {
  return { lock: 'scroll', startX: 0, startY: 0, distance: 0, offset: 0, armed: false };
}

/**
 * Touch pull-to-refresh for the window-scrolled library.
 * Does nothing for a fine pointer (desktop) or for mouse input.
 */
export function usePullToRefresh(options: {
  onRefresh: () => Promise<RefreshFeedback>;
  /** Tests inject this. Production reads the window, the virtualizer's scroll root. */
  getScrollTop?: () => number;
}): PullIndicatorState {
  const onRefreshRef = useRef(options.onRefresh);
  onRefreshRef.current = options.onRefresh;
  const getScrollTopRef = useRef(options.getScrollTop);
  getScrollTopRef.current = options.getScrollTop;

  const [indicator, setIndicator] = useState<PullIndicatorState>(IDLE);

  useEffect(() => {
    const coarseQuery = window.matchMedia?.('(pointer: coarse)');
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    const publishCapability = () => {
      const enabled = isTouchPullDevice(coarseQuery?.matches ?? mediaMatches('(pointer: coarse)'));
      const reducedMotion = motionQuery?.matches ?? mediaMatches('(prefers-reduced-motion: reduce)');
      setIndicator((current) => (
        current.enabled === enabled && current.reducedMotion === reducedMotion
          ? current
          : { ...current, enabled, reducedMotion }
      ));
    };

    publishCapability();
    coarseQuery?.addEventListener?.('change', publishCapability);
    motionQuery?.addEventListener?.('change', publishCapability);
    return () => {
      coarseQuery?.removeEventListener?.('change', publishCapability);
      motionQuery?.removeEventListener?.('change', publishCapability);
    };
  }, []);

  useEffect(() => {
    if (!indicator.enabled) return undefined;

    let session = idleSession();
    let refreshing = false;
    let cancelled = false;
    let shown: PullPhase = 'idle';
    let shownDetail = '';
    let holdTimer: ReturnType<typeof setTimeout> | null = null;

    const scrollTop = () => (getScrollTopRef.current ?? readWindowScrollTop)();
    const reduced = () => mediaMatches('(prefers-reduced-motion: reduce)');

    const clearHold = () => {
      if (holdTimer != null) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const show = (phase: PullPhase, offset: number, detail = '') => {
      if (cancelled) return;
      const tracking = phase === 'pulling' || phase === 'ready' || phase === 'refreshing';
      if (!tracking && phase === shown && detail === shownDetail) return;
      shown = phase;
      shownDetail = detail;
      setIndicator({
        enabled: true,
        phase,
        offset,
        label: indicatorLabel(phase, detail),
        reducedMotion: reduced(),
      });
    };

    const onStart = (event: TouchEvent) => {
      if (refreshing) return;
      clearHold();
      const touch = event.touches[0];
      if (!touch) {
        setPullOverscroll(false);
        return;
      }
      session = beginPull({
        x: touch.clientX,
        y: touch.clientY,
        scrollTop: scrollTop(),
        touchCount: event.touches.length,
        blocked: pullBlocked(event.target),
      });
      // A second finger (or any start that does not arm) replaces the session.
      // Later move and end handlers then return immediately, so containment
      // has to be cleared here or it stays after every finger lifts.
      if (!session.armed) {
        setPullOverscroll(false);
        show('idle', 0);
      }
    };

    const onMove = (event: TouchEvent) => {
      if (refreshing || !session.armed) return;
      const touch = event.touches[0];
      if (!touch) return;
      const result = movePull(session, {
        x: touch.clientX,
        y: touch.clientY,
        scrollTop: scrollTop(),
        touchCount: event.touches.length,
      });
      session = result.session;
      setPullOverscroll(result.preventNativeOverscroll);
      if (result.preventNativeOverscroll && event.cancelable) event.preventDefault();
      if (session.lock === 'pull') show(phaseForPull(session.distance), session.offset);
      else show('idle', 0);
    };

    const finishGesture = (event: TouchEvent, commit: boolean) => {
      const ended = session;
      session = idleSession();
      setPullOverscroll(false);
      if (shouldSuppressClick(ended) && event.cancelable) event.preventDefault();
      if (!commit || refreshing) {
        if (!refreshing) show('idle', 0);
        return;
      }
      refreshing = true;
      show('refreshing', Math.max(ended.offset, 48));
      void onRefreshRef.current()
        .then((feedback) => feedback)
        .catch(() => ({ tone: 'error' as const, message: 'Could not refresh the library' }))
        .then((feedback) => {
          refreshing = false;
          if (cancelled) return;
          const phase: PullPhase = feedback.tone === 'success'
            ? 'success'
            : feedback.tone === 'info'
              ? 'info'
              : 'error';
          show(phase, 0, feedback.message);
          holdTimer = setTimeout(() => show('idle', 0), RESULT_HOLD_MS);
        });
    };

    const onEnd = (event: TouchEvent) => {
      if (!session.armed && session.lock !== 'pull') return;
      finishGesture(event, shouldCommitRefresh(session));
    };

    const onCancel = (event: TouchEvent) => {
      if (!session.armed && session.lock !== 'pull') return;
      finishGesture(event, false);
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: false });
    window.addEventListener('touchcancel', onCancel, { passive: false });

    return () => {
      cancelled = true;
      clearHold();
      setPullOverscroll(false);
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onCancel);
    };
  }, [indicator.enabled]);

  return indicator;
}
