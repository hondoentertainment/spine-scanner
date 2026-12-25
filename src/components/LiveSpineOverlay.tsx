import React, { useEffect, useState } from 'react';
import { liveTitleLabel } from '../shelf/liveAutoAdd.ts';
import { expandLiveTapBox, liveSpineTapLabel } from '../shelf/liveSession.ts';
import { mapCoverBox, type LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import s from './Scanner.module.css';

interface LiveSpineOverlayProps {
  tracks: LiveSpineTrack[];
  sourceSize: { width: number; height: number } | null;
  panelRef: React.RefObject<HTMLElement | null>;
  onSelectTrack?: (track: LiveSpineTrack) => void;
}

const LiveSpineOverlay: React.FC<LiveSpineOverlayProps> = ({
  tracks,
  sourceSize,
  panelRef,
  onSelectTrack,
}) => {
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

  const visible = tracks.filter((track) => track.misses === 0);

  return (
    <div
      className={s.liveSpineOverlay}
      data-testid="live-spine-overlay"
      role="group"
      aria-label="Outlined spines on the live camera"
    >
      {visible.map((track, index) => {
        const visual = mapCoverBox(track.box, sourceSize, display);
        const hit = expandLiveTapBox(visual);
        const title = liveTitleLabel(track);
        const confident = Boolean(title) && (track.added || track.stableReads >= 2);
        return (
          <button
            key={track.trackId}
            type="button"
            data-testid={`live-spine-${track.trackId}`}
            className={s.liveSpineHit}
            style={{
              left: `${hit.left}px`,
              top: `${hit.top}px`,
              width: `${hit.width}px`,
              height: `${hit.height}px`,
            }}
            aria-label={liveSpineTapLabel(track, index)}
            onClick={(event) => {
              event.stopPropagation();
              onSelectTrack?.(track);
            }}
          >
            <span
              className={`${s.liveSpineBox} ${track.added ? s.liveSpineBoxAdded : ''} ${track.skippedSession ? s.liveSpineBoxSkipped : ''} ${confident ? s.liveSpineBoxRead : s.liveSpineBoxPending}`}
              style={{
                left: `${visual.left - hit.left}px`,
                top: `${visual.top - hit.top}px`,
                width: `${visual.width}px`,
                height: `${visual.height}px`,
              }}
            >
              {title ? <span className={s.liveSpineTitle}>{title}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default LiveSpineOverlay;
