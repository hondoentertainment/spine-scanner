import React, { useEffect, useState } from 'react';
import { liveTitleLabel } from '../shelf/liveAutoAdd.ts';
import { mapCoverBox, type LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import s from './Scanner.module.css';

interface LiveSpineOverlayProps {
  tracks: LiveSpineTrack[];
  sourceSize: { width: number; height: number } | null;
  panelRef: React.RefObject<HTMLElement | null>;
}

const LiveSpineOverlay: React.FC<LiveSpineOverlayProps> = ({ tracks, sourceSize, panelRef }) => {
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

  return (
    <div className={s.liveSpineOverlay} data-testid="live-spine-overlay" aria-hidden="true">
      {tracks.filter((track) => track.misses === 0).map((track) => {
        const box = mapCoverBox(track.box, sourceSize, display);
        const title = liveTitleLabel(track);
        const confident = Boolean(title) && (track.added || track.stableReads >= 2);
        return (
          <div
            key={track.trackId}
            data-testid={`live-spine-${track.trackId}`}
            className={`${s.liveSpineBox} ${track.added ? s.liveSpineBoxAdded : ''} ${confident ? s.liveSpineBoxRead : s.liveSpineBoxPending}`}
            style={{
              left: `${box.left}px`,
              top: `${box.top}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            }}
          >
            {title ? <span className={s.liveSpineTitle}>{title}</span> : null}
          </div>
        );
      })}
    </div>
  );
};

export default LiveSpineOverlay;
