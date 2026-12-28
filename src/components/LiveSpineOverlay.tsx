import { Check, ScanLine } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { hasExhaustedLiveRead, isReviewableLiveRead, liveTitleLabel } from '../shelf/liveAutoAdd.ts';
import { mapCoverBox, type LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import s from './Scanner.module.css';

interface LiveSpineOverlayProps {
  tracks: LiveSpineTrack[];
  sourceSize: { width: number; height: number } | null;
  panelRef: React.RefObject<HTMLElement | null>;
  focusedRow?: number | null;
  fit?: 'cover' | 'contain';
  showLabels?: boolean;
  numbered?: LiveSpineTrack[];
  activeId?: string | null;
  latestId?: string | null;
  selectedId?: string | null;
  onInspect?: (track: LiveSpineTrack) => void;
  onFix?: (track: LiveSpineTrack) => void;
  onFocusRow?: (row: number | null) => void;
}

const LiveSpineOverlay: React.FC<LiveSpineOverlayProps> = ({ tracks, sourceSize, panelRef, focusedRow = null, fit = 'cover', showLabels = true, numbered, activeId, latestId, selectedId, onInspect, onFix, onFocusRow }) => {
  const [display, setDisplay] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const update = () => {
      setDisplay({ width: panel.clientWidth, height: panel.clientHeight });
    };
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(panel);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [panelRef]);

  if (!sourceSize || display.width < 8 || display.height < 8 || tracks.length === 0) {
    return null;
  }

  const visible = tracks.filter(track => !track.misses).map(track => ({
    track, box: mapCoverBox(track.box, sourceSize, display, fit),
  }));
  // Use the same mapped pixels as the outlines. Keep the letterbox and the
  // gaps between shelves inactive, and ignore one-frame detections.
  const bands = new Map<number, { top: number; bottom: number; left: number; right: number }>();
  if (onFocusRow) {
    for (const { track, box } of visible) {
      if (track.hits < 2) continue;
      const row = track.rowIndex ?? 1;
      const prior = bands.get(row);
      bands.set(row, {
        top: Math.min(prior?.top ?? display.height, box.top),
        bottom: Math.max(prior?.bottom ?? 0, box.top + box.height),
        left: Math.min(prior?.left ?? display.width, box.left),
        right: Math.max(prior?.right ?? 0, box.left + box.width),
      });
    }
  }
  const rows = [...bands].sort((a, b) => a[1].top - b[1].top);
  return (
    <div className={s.liveSpineOverlay} data-testid="live-spine-overlay">
      {visible.map(({ track, box }) => {
        const number = numbered ? numbered.indexOf(track) + 1 : 0;
        const reading = activeId === track.trackId;
        const selected = selectedId === track.trackId;
        const latest = latestId === track.trackId;
        const readable = isReviewableLiveRead(track);
        const title = readable ? liveTitleLabel(track) : '';
        const confident = !track.clipped && readable && (track.added || track.stableReads >= 2);
        const exhausted = !readable && hasExhaustedLiveRead(track);
        const dimmed = focusedRow !== null && (track.rowIndex ?? 1) !== focusedRow;
        const state = reading ? 'reading' : selected ? 'selected' : latest ? 'latest' : undefined;
        const inspect = onInspect && number && !dimmed && (rows.length <= 1 || focusedRow !== null);
        const fix = !inspect && Boolean(onFix) && !dimmed;
        const tagWidth = box.width >= 37;
        return (
          <div
            key={track.trackId}
            data-highlight={state}
            data-number={number || undefined}
            data-selected={selected || undefined}
            aria-hidden={inspect || fix ? undefined : true}
            data-testid={`live-spine-${track.trackId}`}
            className={`${s.liveSpineBox} ${track.clipped ? s.liveSpineBoxClipped : ''} ${exhausted ? s.liveSpineBoxUnreadable : ''} ${track.added ? s.liveSpineBoxAdded : ''} ${confident ? s.liveSpineBoxRead : s.liveSpineBoxPending} ${dimmed ? s.liveSpineBoxDim : ''}`}
            style={{
              left: `${box.left}px`,
              top: `${box.top}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            }}
          >
            {number > 0 && !dimmed && (box.width >= 19 || state) && (
              <span className={s.spineNumber} aria-hidden="true">
                {reading ? <ScanLine size={13} /> : tagWidth && confident ? <Check size={12} strokeWidth={3} /> : null}
                {number}{tagWidth && (exhausted || track.clipped) ? '?' : ''}
              </span>
            )}
            {inspect ? <button type="button" className={s.inspectSpine}
              aria-label={`Inspect spine ${number}, ${title || (track.clipped ? 'partial' : exhausted ? 'unreadable' : reading ? 'reading' : 'pending')}`}
              aria-pressed={selected} onClick={() => onInspect(track)} /> : null}
            {fix ? <button type="button" className={s.inspectSpine}
              aria-label={`Fix spine, ${title || (track.clipped ? 'partial' : exhausted ? 'unreadable' : 'pending')}`}
              onClick={() => onFix?.(track)} /> : null}
            {showLabels && (title || exhausted || track.clipped) ? <span className={s.liveSpineTitle}>{title || (exhausted ? 'Unreadable' : 'Partial')}{track.clipped ? ' · edge' : ''}</span> : null}
          </div>
        );
      })}
      {rows.map(([row, band], index) => {
        // Avoid ambiguous taps on overlapping or very small bands. Details
        // provides a full-sized alternative for every visible row.
        const top = Math.max(band.top, rows[index - 1]?.[1].bottom ?? 0);
        const bottom = Math.min(band.bottom, rows[index + 1]?.[1].top ?? display.height);
        if (bottom - top < 44 || band.right - band.left < 44) return null;
        return (
          <button key={row} type="button" className={s.rowTarget}
            aria-label={`Focus row ${row}`} aria-pressed={focusedRow === row}
            style={{ top, left: band.left, width: band.right - band.left, height: bottom - top }}
            onClick={() => onFocusRow?.(focusedRow === row ? null : row)}
          />
        );
      })}
    </div>
  );
};

export default LiveSpineOverlay;
