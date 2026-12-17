import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { readWindowScrollTop, usePullToRefresh } from '../usePullToRefresh';
import type { RefreshFeedback } from '../pullToRefresh';

function Harness({
  onRefresh,
  getScrollTop,
}: {
  onRefresh: () => Promise<RefreshFeedback>;
  getScrollTop?: () => number;
}) {
  const pull = usePullToRefresh({ onRefresh, getScrollTop });
  return (
    <div>
      <div data-testid="pull-enabled">{pull.enabled ? 'yes' : 'no'}</div>
      <div data-testid="pull-phase">{pull.phase}</div>
      {pull.phase !== 'idle' && (
        <div
          data-testid="pull-indicator"
          data-reduced-motion={pull.reducedMotion ? 'true' : 'false'}
          style={pull.reducedMotion ? undefined : { transform: `translate3d(-50%, ${pull.offset}px, 0)` }}
        >
          {pull.label}
        </div>
      )}
      <input aria-label="Search title" />
    </div>
  );
}

function installMedia(matches: Record<string, boolean>) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: Boolean(matches[query]),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

function dispatchTouch(
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  points: Array<{ x: number; y: number }>,
  target: EventTarget = window,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = points.map((point, index) => ({ clientX: point.x, clientY: point.y, identifier: index }));
  Object.defineProperty(event, 'touches', {
    value: type === 'touchend' || type === 'touchcancel' ? [] : touches,
  });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  target.dispatchEvent(event);
  return event;
}

async function pullDown(dy: number, target?: EventTarget) {
  await act(async () => {
    dispatchTouch('touchstart', [{ x: 80, y: 40 }], target);
    dispatchTouch('touchmove', [{ x: 80, y: 40 + dy }], target);
    dispatchTouch('touchend', [{ x: 80, y: 40 + dy }], target);
  });
}

describe('usePullToRefresh', () => {
  const restoreMedia: Array<() => void> = [];

  afterEach(() => {
    while (restoreMedia.length) restoreMedia.pop()?.();
    document.documentElement.style.overscrollBehaviorY = '';
    document.body.style.overscrollBehaviorY = '';
    document.querySelector('[aria-modal="true"]')?.remove();
    vi.useRealTimers();
  });

  it('does nothing on a desktop pointer, including touch events', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': false }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    expect(screen.getByTestId('pull-enabled')).toHaveTextContent('no');
    await pullDown(120);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(screen.queryByTestId('pull-indicator')).not.toBeInTheDocument();
  });

  it('ignores mouse drags on a touch device', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    await act(async () => {
      fireEvent.mouseDown(window, { clientX: 80, clientY: 40 });
      fireEvent.mouseMove(window, { clientX: 80, clientY: 180 });
      fireEvent.mouseUp(window, { clientX: 80, clientY: 180 });
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('refreshes from a downward touch at the top and then lets native overscroll go', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true, '(prefers-reduced-motion: reduce)': false }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);

    let moveEvent!: Event;
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 40 }]);
      moveEvent = dispatchTouch('touchmove', [{ x: 80, y: 140 }]);
    });
    expect(moveEvent.defaultPrevented).toBe(true);
    expect(document.documentElement.style.overscrollBehaviorY).toBe('contain');
    expect(screen.getByTestId('pull-indicator')).toHaveTextContent('Release to refresh');

    await act(async () => {
      dispatchTouch('touchend', [{ x: 80, y: 140 }]);
    });
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(document.documentElement.style.overscrollBehaviorY).toBe('');
    expect(document.body.style.overscrollBehaviorY).toBe('');
    expect(screen.getByTestId('pull-indicator')).toHaveTextContent('Library synced');
  });

  it('does not contain overscroll or refresh when the virtualized list is scrolled', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 320} />);

    let moveEvent!: Event;
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 40 }]);
      moveEvent = dispatchTouch('touchmove', [{ x: 80, y: 180 }]);
      dispatchTouch('touchend', [{ x: 80, y: 180 }]);
    });
    expect(moveEvent.defaultPrevented).toBe(false);
    expect(document.documentElement.style.overscrollBehaviorY).toBe('');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not take over a gesture that is already in native overscroll', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library reloaded' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => -24} />);

    let moveEvent!: Event;
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 40 }]);
      moveEvent = dispatchTouch('touchmove', [{ x: 80, y: 160 }]);
      dispatchTouch('touchend', [{ x: 80, y: 160 }]);
    });
    expect(moveEvent.defaultPrevented).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('lets an upward move scroll the list', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    let moveEvent!: Event;
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 20, y: 200 }]);
      moveEvent = dispatchTouch('touchmove', [{ x: 20, y: 40 }]);
      dispatchTouch('touchend', [{ x: 20, y: 40 }]);
    });
    expect(moveEvent.defaultPrevented).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('shows the indicator without a travel transform when reduced motion is on', async () => {
    restoreMedia.push(installMedia({
      '(pointer: coarse)': true,
      '(prefers-reduced-motion: reduce)': true,
    }));
    const onRefresh = vi.fn(async () => ({ tone: 'error' as const, message: 'Could not refresh the library' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 40 }]);
      dispatchTouch('touchmove', [{ x: 80, y: 130 }]);
    });
    const indicator = screen.getByTestId('pull-indicator');
    expect(indicator).toHaveAttribute('data-reduced-motion', 'true');
    expect(indicator.style.transform).toBe('');
    expect(indicator).toHaveTextContent('Release to refresh');
    await act(async () => {
      dispatchTouch('touchend', [{ x: 80, y: 130 }]);
    });
    expect(screen.getByTestId('pull-indicator')).toHaveTextContent('Could not refresh the library');
  });

  it('clears overscroll containment when a second finger cancels the pull', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 40 }]);
      dispatchTouch('touchmove', [{ x: 80, y: 140 }]);
    });
    expect(document.documentElement.style.overscrollBehaviorY).toBe('contain');
    expect(document.body.style.overscrollBehaviorY).toBe('contain');

    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 140 }, { x: 140, y: 150 }]);
      dispatchTouch('touchmove', [{ x: 80, y: 180 }, { x: 140, y: 190 }]);
      dispatchTouch('touchend', [{ x: 80, y: 180 }, { x: 140, y: 190 }]);
    });
    expect(document.documentElement.style.overscrollBehaviorY).toBe('');
    expect(document.body.style.overscrollBehaviorY).toBe('');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not refresh from a text field or while a modal is open', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    await pullDown(120, screen.getByLabelText('Search title'));
    expect(onRefresh).not.toHaveBeenCalled();

    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    await pullDown(120);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('shows an error if the refresh throws, and a cancelled touch does not refresh', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => {
      throw new Error('boom');
    });
    const { unmount } = render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    await pullDown(120);
    expect(screen.getByTestId('pull-indicator')).toHaveTextContent('Could not refresh the library');
    unmount();

    const cancelled = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    render(<Harness onRefresh={cancelled} getScrollTop={() => 0} />);
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 80, y: 40 }]);
      dispatchTouch('touchmove', [{ x: 80, y: 150 }]);
      dispatchTouch('touchcancel', [{ x: 80, y: 150 }]);
    });
    expect(cancelled).not.toHaveBeenCalled();
    expect(document.documentElement.style.overscrollBehaviorY).toBe('');
  });

  it('ignores a second pull while a refresh is in flight', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    let resolveRefresh: (value: RefreshFeedback) => void = () => {};
    const onRefresh = vi.fn(() => new Promise<RefreshFeedback>((resolve) => {
      resolveRefresh = resolve;
    }));
    render(<Harness onRefresh={onRefresh} getScrollTop={() => 0} />);
    await pullDown(120);
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(screen.getByTestId('pull-indicator')).toHaveTextContent('Refreshing…');
    await pullDown(120);
    expect(onRefresh).toHaveBeenCalledOnce();
    await act(async () => {
      resolveRefresh({ tone: 'success', message: 'Library synced' });
    });
    expect(screen.getByTestId('pull-indicator')).toHaveTextContent('Library synced');
  });

  it('keeps the window reader for the virtualizer scroll root', () => {
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    expect(readWindowScrollTop()).toBeGreaterThanOrEqual(0);
    expect(readWindowScrollTop()).toBeLessThan(1);
  });

  it('releases the gesture when the list scrolls away from the top', async () => {
    restoreMedia.push(installMedia({ '(pointer: coarse)': true }));
    const onRefresh = vi.fn(async () => ({ tone: 'success' as const, message: 'Library synced' }));
    function LiveScroll() {
      const [top, setTop] = useState(0);
      const pull = usePullToRefresh({ onRefresh, getScrollTop: () => top });
      return (
        <button type="button" onClick={() => setTop(80)}>
          {pull.phase}
        </button>
      );
    }
    render(<LiveScroll />);
    await act(async () => {
      dispatchTouch('touchstart', [{ x: 10, y: 10 }]);
      dispatchTouch('touchmove', [{ x: 10, y: 90 }]);
    });
    expect(screen.getByRole('button')).toHaveTextContent('ready');
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    let moveEvent!: Event;
    await act(async () => {
      moveEvent = dispatchTouch('touchmove', [{ x: 10, y: 140 }]);
      dispatchTouch('touchend', [{ x: 10, y: 140 }]);
    });
    expect(moveEvent.defaultPrevented).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
