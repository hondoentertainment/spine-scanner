import { ScanLine, X } from 'lucide-react';
import type { LiveReadPreview } from '../hooks/useLiveSpineLook.ts';
import { hasExhaustedLiveRead, isReviewableLiveRead, liveTitleLabel } from '../shelf/liveAutoAdd.ts';
import type { LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import s from './Scanner.module.css';

interface ReadoutProps {
  spines: LiveSpineTrack[];
  activeId?: string | null;
  latest?: LiveReadPreview | null;
  selection: { id: string; crop: string; retained?: LiveSpineTrack } | null;
  paused: boolean;
  hint: string;
  onClear: () => void;
  onPickMatch?: (track: LiveSpineTrack) => void;
}

/** Use the same frame-local numbers as the camera. Never pair a pending
 * spine's number with another spine's most recent successful read. */
export default function LiveShelfReadout({ spines, activeId, latest, selection, paused, hint, onClear, onPickMatch }: ReadoutProps) {
  const selected = spines.find(track => track.trackId === selection?.id)
    ?? (selection?.retained?.trackId === selection?.id ? selection?.retained : undefined);
  const last = spines.find(track => track.trackId === latest?.trackId);
  const active = spines.find(track => track.trackId === activeId);
  const track = selected ?? last ?? active;
  const number = track ? spines.indexOf(track) + 1 : 0;
  const readable = track && isReviewableLiveRead(track);
  const title = readable ? liveTitleLabel(track) || track.isbn : '';
  const author = readable && track.author && !/^unknown( author)?$/i.test(track.author) ? track.author : '';
  const preview = track && track === last ? latest?.previewUrl : selected && selection?.crop;
  const state = paused ? 'Paused' : selected ? 'Selected' : last ? 'Last read' : active ? 'Reading' : 'Live shelf';
  const issue = track?.clipped ? 'Partial spine' : track && hasExhaustedLiveRead(track) && !readable ? 'Unreadable' : '';
  const detail = issue ? track?.clipped ? 'Fit the whole book in view' : 'Move closer and retry'
    : author || (title && track?.isbn !== title ? track?.isbn : '') || (selected ? hint : '');
  return (
    <div className={s.readout} data-testid="shelf-readout" data-inspecting={Boolean(selected) || undefined}>
      {preview ? <img className={s.readoutCrop} src={preview} alt={number > 0 ? `Camera crop of spine ${number}` : 'Camera crop of selected spine'} />
        : <span className={s.readoutIcon} aria-hidden="true"><ScanLine size={27} /></span>}
      <div className={s.readoutText} role="status" aria-live="polite" aria-atomic="true">
        <span className={s.readoutLabel}>{state}{number > 0 && ` · Spine ${number}`}</span>
        <strong>{title || issue || (selected ? track === active ? 'Reading…' : 'Waiting for a read' : hint)}</strong>
        {detail && <span className={s.readoutDetail}>{detail}</span>}
      </div>
      {selected && onPickMatch && track && (
        <button className={s.pickMatch} type="button" onClick={() => onPickMatch(track)}>Pick match</button>
      )}
      {selected && <button className={s.clearSelection} type="button" onClick={onClear} aria-label="Close spine inspection"><X size={19} /></button>}
    </div>
  );
}
