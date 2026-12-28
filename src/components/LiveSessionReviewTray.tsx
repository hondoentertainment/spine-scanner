import React, { useId, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { liveTitleLabel } from '../shelf/liveAutoAdd.ts';
import { sessionTraySummary, type LiveSessionAdd } from '../shelf/liveSession.ts';
import type { LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import s from './LiveSessionReviewTray.module.css';

interface LiveSessionReviewTrayProps {
  added: LiveSessionAdd[];
  review: LiveSpineTrack[];
  onUndo: (entry: LiveSessionAdd) => void;
  onOpen: (entry: LiveSessionAdd) => void;
  onPickMatch: (track: LiveSpineTrack) => void;
}

const LiveSessionReviewTray: React.FC<LiveSessionReviewTrayProps> = ({
  added,
  review,
  onUndo,
  onOpen,
  onPickMatch,
}) => {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const summary = sessionTraySummary(added.length, review.length);

  if (added.length === 0 && review.length === 0) return null;

  return (
    <div className={s.tray} data-testid="live-session-review-tray">
      <button
        type="button"
        className={s.toggle}
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="live-session-review-toggle"
        onClick={() => setOpen((value) => !value)}
      >
        <span className={s.summary}>{summary}</span>
        <span className={s.toggleLabel}>{open ? 'Hide' : 'Review'}</span>
        {open ? <ChevronDown size={16} aria-hidden /> : <ChevronUp size={16} aria-hidden />}
      </button>

      {open ? (
        <div id={panelId} className={s.panel} data-testid="live-session-review-panel">
          <section aria-label="Added this session">
            <h3 className={s.heading}>Added</h3>
            {added.length === 0 ? (
              <p className={s.empty}>No books added yet.</p>
            ) : (
              <ul className={s.list}>
                {added.map((entry) => (
                  <li key={entry.id} className={s.row}>
                    <span className={s.rowTitle}>{entry.title}</span>
                    <span className={s.rowActions}>
                      <button
                        type="button"
                        className={s.action}
                        onClick={() => onUndo(entry)}
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        className={s.action}
                        onClick={() => onOpen(entry)}
                      >
                        Open
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Needs review">
            <h3 className={s.heading}>Needs review</h3>
            {review.length === 0 ? (
              <p className={s.empty}>Every outlined spine is settled.</p>
            ) : (
              <ul className={s.list}>
                {review.map((track, index) => {
                  const title = liveTitleLabel(track) || `Spine ${index + 1}`;
                  return (
                    <li key={track.trackId} className={s.row}>
                      <span className={s.rowTitle}>{title}</span>
                      <button
                        type="button"
                        className={s.pick}
                        onClick={() => onPickMatch(track)}
                      >
                        Pick match
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
};

export default LiveSessionReviewTray;
