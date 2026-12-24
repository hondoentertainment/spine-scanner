import { useMemo, useState } from 'react';
import { MapPin, X } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useScanShelfTagStore } from '../store/useScanShelfTagStore.ts';
import { formatPhysicalLocation, hasPhysicalLocation } from '../utils/physicalLocation.ts';
import {
  scanLocationFieldChoices,
  uniqueShelfLocations,
} from '../utils/scanShelfLocations.ts';
import s from './ScanShelfTag.module.css';

export default function ScanShelfTag() {
  const books = useBookStore((state) => state.books);
  const location = useScanShelfTagStore((state) => state.location);
  const lastBatchIds = useScanShelfTagStore((state) => state.lastBatchIds);
  const setLocation = useScanShelfTagStore((state) => state.setLocation);
  const clearLocation = useScanShelfTagStore((state) => state.clearLocation);
  const applyToLastBatch = useScanShelfTagStore((state) => state.applyToLastBatch);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(location);
  const [note, setNote] = useState('');

  const tagged = hasPhysicalLocation(location);
  const choices = useMemo(() => uniqueShelfLocations(books), [books]);
  const roomChoices = useMemo(() => scanLocationFieldChoices(books, 'locationRoom'), [books]);
  const caseChoices = useMemo(
    () => scanLocationFieldChoices(books, 'locationCase', { locationRoom: draft.locationRoom }),
    [books, draft.locationRoom],
  );
  const shelfChoices = useMemo(
    () => scanLocationFieldChoices(books, 'locationShelf', {
      locationRoom: draft.locationRoom,
      locationCase: draft.locationCase,
    }),
    [books, draft.locationCase, draft.locationRoom],
  );

  const openEditor = () => {
    setDraft(location);
    setOpen(true);
    setNote('');
  };

  const closeEditor = () => {
    setDraft(location);
    setOpen(false);
  };

  const commitDraft = () => {
    if (!hasPhysicalLocation(draft)) {
      setNote('Enter a room, bookcase, or shelf.');
      return;
    }
    setLocation(draft);
    setOpen(false);
    setNote(`Tagging new books as ${formatPhysicalLocation(draft)}.`);
  };

  const pickChoice = (choice: (typeof choices)[number]) => {
    setDraft(choice);
    setLocation(choice);
    setOpen(false);
    setNote(`Tagging new books as ${choice.label}.`);
  };

  const applyBatch = () => {
    const next = open && hasPhysicalLocation(draft) ? draft : location;
    const count = applyToLastBatch(next);
    if (count === 0) {
      setNote('Set a shelf tag first, then apply it to this batch.');
      setOpen(true);
      return;
    }
    if (open && hasPhysicalLocation(draft)) setLocation(draft);
    setOpen(false);
    setNote(`Tagged ${count} just-scanned ${count === 1 ? 'book' : 'books'} as ${formatPhysicalLocation(next)}.`);
  };

  return (
    <div className={s.bar} data-testid="scan-shelf-tag">
      <div className={s.row}>
        <button
          type="button"
          className={`glass ${s.pill} ${tagged ? s.pillActive : ''}`}
          aria-expanded={open}
          aria-controls="scan-shelf-tag-panel"
          onClick={() => (open ? closeEditor() : openEditor())}
        >
          <MapPin size={16} aria-hidden />
          {tagged ? formatPhysicalLocation(location) : 'Tag shelf'}
        </button>
        {tagged && (
          <button
            type="button"
            className={s.clear}
            aria-label="Clear shelf tag"
            onClick={() => {
              clearLocation();
              setDraft({ locationRoom: '', locationCase: '', locationShelf: '' });
              setNote('Shelf tag cleared. New books will stay unassigned.');
            }}
          >
            <X size={16} aria-hidden />
          </button>
        )}
        {lastBatchIds.length > 0 && (
          <button
            type="button"
            className={`glass ${s.apply}`}
            onClick={applyBatch}
          >
            {lastBatchIds.length === 1
              ? 'Apply to 1 just-scanned book'
              : `Apply to ${lastBatchIds.length} just-scanned books`}
          </button>
        )}
      </div>

      {open && (
        <div id="scan-shelf-tag-panel" className={`glass ${s.panel}`} role="group" aria-label="Shelf tag">
          {choices.length > 0 && (
            <div className={s.quickPicks} role="list" aria-label="Existing shelf locations">
              {choices.slice(0, 8).map((choice) => (
                <button
                  key={choice.key}
                  type="button"
                  className={s.quickPick}
                  onClick={() => pickChoice(choice)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          )}
          <div className={s.fields}>
            <label>
              Room
              <input
                list="scan-shelf-rooms"
                value={draft.locationRoom}
                onChange={(event) => setDraft({ ...draft, locationRoom: event.target.value })}
                placeholder="Study"
                autoComplete="off"
              />
            </label>
            <label>
              Bookcase
              <input
                list="scan-shelf-cases"
                value={draft.locationCase}
                onChange={(event) => setDraft({ ...draft, locationCase: event.target.value })}
                placeholder="Oak"
                autoComplete="off"
              />
            </label>
            <label>
              Shelf
              <input
                list="scan-shelf-shelves"
                value={draft.locationShelf}
                onChange={(event) => setDraft({ ...draft, locationShelf: event.target.value })}
                placeholder="2"
                autoComplete="off"
              />
            </label>
          </div>
          <datalist id="scan-shelf-rooms">
            {roomChoices.map((value) => <option key={value} value={value} />)}
          </datalist>
          <datalist id="scan-shelf-cases">
            {caseChoices.map((value) => <option key={value} value={value} />)}
          </datalist>
          <datalist id="scan-shelf-shelves">
            {shelfChoices.map((value) => <option key={value} value={value} />)}
          </datalist>
          <div className={s.actions}>
            <button type="button" className={s.secondary} onClick={closeEditor}>
              Cancel
            </button>
            <button type="button" className={s.primary} onClick={commitDraft}>
              Use this shelf
            </button>
          </div>
        </div>
      )}

      {note ? <p className={s.note} role="status">{note}</p> : null}
    </div>
  );
}
