import React, { useEffect, useId, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { liveMatchQuery, candidateKey } from '../shelf/liveSession.ts';
import { searchShelfMatches } from '../shelf/shelfLookup.ts';
import type { LiveSpineTrack } from '../shelf/liveSpineLook.ts';
import type { ShelfMetadataHit } from '../shelf/types.ts';
import s from './LiveSpineFixSheet.module.css';

interface LiveSpineFixSheetProps {
  track: LiveSpineTrack;
  previewUrl: string;
  alreadyAdded: boolean;
  onClose: () => void;
  onConfirm: (hit: ShelfMetadataHit) => void | Promise<void>;
  searchMatches?: (query: string, evidence?: { title: string; author: string }) => Promise<ShelfMetadataHit[]>;
}

const LiveSpineFixSheet: React.FC<LiveSpineFixSheetProps> = ({
  track,
  previewUrl,
  alreadyAdded,
  onClose,
  onConfirm,
  searchMatches = (query, evidence) => searchShelfMatches(query, fetch, evidence),
}) => {
  const titleId = useId();
  const searchId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState(() => liveMatchQuery(track));
  const [matches, setMatches] = useState<ShelfMetadataHit[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const searchSeq = useRef(0);
  const ocrLine = [track.title, track.author].filter((part) => part.trim()).join(' · ');
  const selected = matches.find((hit) => candidateKey(hit) === selectedKey) ?? null;

  const runSearch = async (value: string) => {
    const clean = value.trim();
    if (clean.length < 2) {
      setMatches([]);
      setSelectedKey('');
      setNote('Type a title or author to search.');
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    setNote('');
    try {
      const initial = liveMatchQuery(track);
      const found = await searchMatches(clean, clean === initial ? { title: track.title, author: track.author } : undefined);
      if (seq !== searchSeq.current) return;
      setMatches(found.slice(0, 5));
      setSelectedKey(found[0] ? candidateKey(found[0]) : '');
      setNote(found.length === 0 ? 'No matches. Try a different title or author.' : '');
    } catch {
      if (seq !== searchSeq.current) return;
      setMatches([]);
      setSelectedKey('');
      setNote('Could not search right now. Try again in a moment.');
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  };

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const initial = liveMatchQuery(track);
    setQuery(initial);
    if (initial) void runSearch(initial);
    else {
      setMatches([]);
      setSelectedKey('');
      setNote('No title yet. Search by title or author.');
    }
    // Search once when the sheet opens for this spine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.trackId]);

  const confirm = async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      await onConfirm(selected);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={s.backdrop} data-testid="live-spine-fix-sheet">
      <button type="button" className={s.scrim} aria-label="Close spine match" onClick={onClose} />
      <div
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={s.header}>
          <h2 id={titleId} className={s.title}>
            {alreadyAdded ? 'Replace this book' : 'Match this spine'}
          </h2>
          <button
            ref={closeRef}
            type="button"
            className={s.close}
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className={s.previewRow}>
          {previewUrl ? (
            <img className={s.preview} src={previewUrl} alt="Cropped spine preview" />
          ) : (
            <div className={s.previewFallback} aria-hidden="true">Spine</div>
          )}
          <div className={s.ocr}>
            <p className={s.ocrLabel}>Read from the spine</p>
            <p className={s.ocrText}>{ocrLine || 'No title read yet'}</p>
          </div>
        </div>

        <form
          className={s.searchRow}
          onSubmit={(event) => {
            event.preventDefault();
            void runSearch(query);
          }}
        >
          <label className={s.searchLabel} htmlFor={searchId}>Search title or author</label>
          <div className={s.searchControls}>
            <input
              id={searchId}
              className={s.searchInput}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Title or author"
              autoComplete="off"
            />
            <button type="submit" className={s.searchBtn} disabled={searching}>
              <Search size={16} aria-hidden />
              {searching ? 'Searching…' : 'Search'}
            </button>
          </div>
        </form>

        {note ? <p className={s.note} role="status">{note}</p> : null}

        <ul className={s.matchList} aria-label="Top matches">
          {matches.map((hit) => {
            const key = candidateKey(hit);
            const active = key === selectedKey;
            return (
              <li key={`${hit.source}-${key}`}>
                <button
                  type="button"
                  className={`${s.matchBtn} ${active ? s.matchBtnActive : ''}`}
                  aria-pressed={active}
                  aria-label={`Select ${hit.title} by ${hit.author}`}
                  onClick={() => setSelectedKey(key)}
                >
                  {hit.thumbnail ? (
                    <img className={s.cover} src={hit.thumbnail} alt="" />
                  ) : (
                    <span className={s.coverFallback} aria-hidden="true">
                      {hit.title.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className={s.matchCopy}>
                    <span className={s.matchTitle}>{hit.title}</span>
                    <span className={s.matchAuthor}>{hit.author}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <button
          type="button"
          className={s.confirm}
          data-testid="live-spine-fix-confirm"
          disabled={!selected || saving}
          onClick={() => { void confirm(); }}
        >
          {alreadyAdded ? 'Replace' : 'Add this book'}
        </button>
      </div>
    </div>
  );
};

export default LiveSpineFixSheet;
