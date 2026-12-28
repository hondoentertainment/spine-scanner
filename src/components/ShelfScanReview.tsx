import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, CircleCheck, CircleMinus, Copy, Pencil, Plus, Search, SlidersHorizontal, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { lookupReplacementByIsbn } from '../barcode/lookupReplacement.ts';
import {
  boxAroundTap,
  boxToPercent,
  createMissedSpineItem,
  isUsableBox,
  photoPointFromEvent,
  type PhotoSize,
} from '../shelf/overlayLayout.ts';
import { planShelfImport } from '../shelf/reviewImport.ts';
import { canMatchLiveReviewWork, matchLiveReviewWorks, applyLiveReviewMatches, MAX_REVIEW_MATCHES } from '../shelf/reviewCatalogBatch.ts';
import { searchShelfMatches } from '../shelf/shelfLookup.ts';
import { normalizeCatalogText, validatedCatalogIsbn } from '../shelf/catalogRanking.ts';
import type { ShelfMetadataHit, ShelfPhotoCoverage, ShelfReviewItem } from '../shelf/types.ts';
import { useBookStore } from '../store/useBookStore.ts';
import type { BookEntry, Shelf } from '../types.ts';
import { formatPhysicalLocation, normalizePhysicalLocation, hasPhysicalLocation } from '../utils/physicalLocation.ts';
import { normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import IsbnBarcodeFallback from './IsbnBarcodeFallback.tsx';
import VisionAssistControls from './VisionAssistControls.tsx';
import s from './ShelfScanReview.module.css';

interface ShelfScanReviewProps {
  items: ShelfReviewItem[];
  live?: boolean;
  coverage?: ShelfPhotoCoverage;
  onChange: (items: ShelfReviewItem[]) => void;
  onConfirm: (items: ShelfReviewItem[]) => void;
  onCancel: () => void;
  /** Let the live scanner remember a rejection even after the row is deleted. */
  onRemove?: (item: ShelfReviewItem) => void;
  /** Captured whole-shelf photo. Overlay boxes need this image. */
  photoUrl?: string;
  /** Named shelves for inline assignment. Defaults to the library store. */
  shelves?: Shelf[];
  /** Alternate matches when a spine was paired with the wrong book. */
  searchMatches?: (query: string) => Promise<ShelfMetadataHit[]>;
  /** ISBN lookup for the barcode fallback. Defaults to the scanner's metadata resolver. */
  lookupIsbn?: (isbn: string) => Promise<ShelfMetadataHit | null>;
  /** Test seam for a decoded barcode. Production leaves this unset and uses the camera. */
  readBarcode?: () => Promise<string | null>;
  visionAssistEnabled?: boolean;
  onVisionAssistToggle?: (enabled: boolean) => void;
  onBoostVision?: () => void;
  visionBoosting?: boolean;
  visionNotice?: string;
  showVisionBoost?: boolean;
}

const STATUS_OPTIONS: { value: BookEntry['status']; label: string }[] = [
  { value: 'to-read', label: 'Want to read' },
  { value: 'reading', label: 'Reading' },
  { value: 'read', label: 'Read' },
  { value: 'dnf', label: 'Did Not Finish' },
];

// Even clicking the already-selected Keep/Skip is an explicit user decision.
function markLiveReviewed(item: ShelfReviewItem): ShelfReviewItem {
  return item.liveReview
    ? { ...item, liveReview: { ...item.liveReview, userEdited: true } }
    : item;
}

function offerIsbnBarcode(item: ShelfReviewItem, editing: boolean): boolean {
  if (editing) return true;
  return item.needsReview || item.confidence < 0.85;
}

function confidenceHint(item: ShelfReviewItem): string {
  if (item.reviewReason && (item.decision === 'reject' || item.title === 'Unknown Title')) return item.reviewReason;
  if (item.liveReview && item.isbn && item.metadataSource !== 'manual' && item.reviewReason) return item.reviewReason;
  if (item.detectionMethod === 'manual') return 'Added by hand. Confirm the title and author.';
  if (item.detectionMethod === 'text-search' && !item.isbn && item.reviewReason) return item.reviewReason;
  if (item.confidence >= 0.85 && !item.needsReview) return 'Looks right';
  if (item.confidence >= 0.6) return 'Check this match';
  if (item.reviewReason) return item.reviewReason;
  return 'Low confidence. Confirm or skip.';
}

function bookLabel(item: ShelfReviewItem, index: number): string {
  return item.title.trim() || `spine ${index + 1}`;
}

function LiveSpinePreview({ item, index }: { item: ShelfReviewItem; index: number }) {
  const [expanded, setExpanded] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const zoom = useRef<HTMLDivElement>(null);
  const detailId = React.useId();
  const label = `spine ${index + 1}, ${bookLabel(item, index)}`;
  useLayoutEffect(() => {
    if (!expanded) return;
    zoom.current?.focus({ preventScroll: true });
    zoom.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded]);
  return (
    <div className={s.capture} onKeyDown={(event) => {
      if (expanded && event.key === 'Escape') {
        event.stopPropagation();
        setExpanded(false);
        toggle.current?.focus();
      }
    }}>
      <button type="button" ref={toggle} className={s.inspect} aria-expanded={expanded}
        aria-label={`${expanded ? 'Collapse' : 'Enlarge'} scanned ${label}`}
        aria-controls={detailId} onClick={() => setExpanded(value => !value)}>
        {expanded ? <><ZoomOut size={18} aria-hidden /> Show full spine</> : (
          <>
            <img src={item.previewUrl} alt={`Scanned ${label}`} loading="lazy"
              onLoad={({ currentTarget }) => setPortrait(currentTarget.naturalHeight > currentTarget.naturalWidth)} />
            <ZoomIn size={19} aria-hidden />
          </>
        )}
      </button>
      <div id={detailId} hidden={!expanded}>
        {expanded && (
          <>
            <div ref={zoom} role="region" aria-label={`Enlarged ${label}`} aria-describedby={`${detailId}-hint`}
              tabIndex={0} className={s.enlarged}>
              <img src={item.previewUrl} alt={`Scanned ${label}`} className={portrait ? s.portrait : undefined}
                onLoad={() => {
                  const viewport = zoom.current;
                  if (viewport) viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
                }} />
            </div>
            <p className={s.zoomHint} id={`${detailId}-hint`}>Swipe or use the arrow keys to see more.</p>
            {item.rawText.trim() && (
              <p className={s.readText}><strong>Text read from spine</strong>{item.rawText.trim()}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const ShelfScanReview: React.FC<ShelfScanReviewProps> = ({
  items,
  live = false,
  coverage,
  onChange,
  onConfirm,
  onCancel,
  onRemove,
  photoUrl,
  shelves: shelvesProp,
  searchMatches,
  lookupIsbn = lookupReplacementByIsbn,
  readBarcode,
  visionAssistEnabled = false,
  onVisionAssistToggle,
  onBoostVision,
  visionBoosting = false,
  visionNotice = '',
  showVisionBoost = false,
}) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const photoFrameRef = useRef<HTMLDivElement>(null);
  const itemNodes = useRef<Record<string, HTMLLIElement | null>>({});
  const latestItems = useRef(items);
  const searchRequest = useRef(0);
  const batchMatchRequest = useRef<AbortController | null>(null);
  const focusMissedId = useRef<string | null>(null);
  const storeBooks = useBookStore((state) => state.books);
  const storeShelves = useBookStore((state) => state.shelves);
  const shelves = shelvesProp ?? storeShelves;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [barcodeId, setBarcodeId] = useState<string | null>(null);
  const [matches, setMatches] = useState<ShelfMetadataHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [batchMatching, setBatchMatching] = useState(false);
  const [batchMatchNote, setBatchMatchNote] = useState('');
  const matchableCount = items.filter(canMatchLiveReviewWork).length;
  const [searchNote, setSearchNote] = useState('');
  const [noteForId, setNoteForId] = useState<string | null>(null);
  const [photoSize, setPhotoSize] = useState<PhotoSize | null>(null);
  const [liveNote, setLiveNote] = useState('');
  const [batchShelfId, setBatchShelfId] = useState('');
  const [organizing, setOrganizing] = useState(false);
  const [batchStatus, setBatchStatus] = useState<BookEntry['status'] | ''>('');
  const [batchLocation, setBatchLocation] = useState({ locationRoom: '', locationCase: '', locationShelf: '' });
  const hasBatchLocation = hasPhysicalLocation(batchLocation);
  const importPlan = useMemo(() => planShelfImport(items, storeBooks), [items, storeBooks]);
  const addable = importPlan.filter((row) => row.decision === 'add').length;
  const duplicates = importPlan.filter((row) => row.decision === 'in-library' || row.decision === 'in-photo').length;
  const batchShelf = shelves.find((shelf) => shelf.id === batchShelfId);
  const kept = items.filter((item) => item.decision === 'accept').length;
  const skipped = items.length - kept;
  const boxedItems = useMemo(
    () => items.filter((item) => isUsableBox(item.box, photoSize)),
    [items, photoSize],
  );
  const hasPhoto = Boolean(photoUrl);
  const hasBoxes = boxedItems.length > 0;

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: live });
    if (live) headingRef.current?.scrollIntoView?.({ block: 'start' });
    return () => { searchRequest.current += 1; batchMatchRequest.current?.abort(); };
  }, [live]);

  useLayoutEffect(() => {
    latestItems.current = items;
    const id = focusMissedId.current;
    if (!id || editingId !== id) return;
    const node = itemNodes.current[id];
    const input = node?.querySelector<HTMLInputElement>('input');
    if (input) {
      focusMissedId.current = null;
      node?.scrollIntoView?.({ block: 'nearest' });
      input.focus();
    }
  }, [items, editingId]);

  const clearSearch = () => {
    searchRequest.current += 1;
    setSearching(false);
    setMatches([]);
    setSearchNote('');
    setNoteForId(null);
  };

  const update = (id: string, patch: Partial<ShelfReviewItem>) => {
    // A barcode lookup may finish after the reader organizes other rows.
    // Merge into the latest review instead of the lookup's original snapshot.
    onChange(latestItems.current.map((item) => (item.id === id ? markLiveReviewed({ ...item, ...patch }) : item)));
  };

  const updateIdentity = (id: string, patch: Partial<ShelfReviewItem>) => {
    clearSearch();
    update(id, patch);
  };

  const organizeBooks = () => {
    if (!batchShelf && !batchStatus && !hasBatchLocation) return;
    const addIds = new Set(importPlan.filter((row) => row.decision === 'add').map((row) => row.item.id));
    const location = normalizePhysicalLocation(batchLocation);
    onChange(items.map((item) => {
      if (!addIds.has(item.id)) return item;
      return markLiveReviewed({
        ...item,
        ...(batchStatus ? { status: batchStatus } : {}),
        ...(batchShelf ? { shelfIds: [...new Set([...(item.shelfIds ?? []), batchShelf.id])] } : {}),
        ...(location.locationRoom ? { locationRoom: location.locationRoom } : {}),
        ...(location.locationCase ? { locationCase: location.locationCase } : {}),
        ...(location.locationShelf ? { locationShelf: location.locationShelf } : {}),
      });
    }));
    setBatchShelfId('');
    setBatchStatus('');
    setBatchLocation({ locationRoom: '', locationCase: '', locationShelf: '' });
    setLiveNote(`Organized ${addable} ${addable === 1 ? 'book' : 'books'} to add.`);
  };

  const revealItem = (id: string, openEditor: boolean) => {
    setSelectedId(id);
    if (openEditor) {
      setEditingId(id);
      setBarcodeId(null);
      clearSearch();
    }
    const node = itemNodes.current[id];
    node?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    node?.focus?.();
  };

  const toggleEdit = (id: string) => {
    setSelectedId(id);
    setEditingId((current) => (current === id ? null : id));
    setBarcodeId(null);
    clearSearch();
  };

  const openBarcode = (id: string) => {
    setEditingId(null);
    clearSearch();
    setBarcodeId(id);
  };

  const removeItem = (id: string) => {
    const removed = items.find((item) => item.id === id);
    if (removed) onRemove?.(removed);
    const next = items.filter((item) => item.id !== id);
    onChange(next);
    if (editingId === id) {
      setEditingId(null);
      clearSearch();
    }
    if (barcodeId === id) setBarcodeId(null);
    if (selectedId === id) setSelectedId(null);
    setLiveNote('Removed that detection.');
  };

  const addMissedSpine = (box?: ShelfReviewItem['box']) => {
    const item = createMissedSpineItem(items, box);
    onChange([...items, item]);
    setSelectedId(item.id);
    setEditingId(item.id);
    setBarcodeId(null);
    clearSearch();
    focusMissedId.current = item.id;
    setLiveNote('Added a missed spine. Enter the title and author.');
  };

  const startAddMissed = () => {
    if (hasPhoto && photoSize) {
      const neighbors = items.flatMap((item) => (isUsableBox(item.box, photoSize) ? [item.box] : []));
      addMissedSpine(boxAroundTap(photoSize.width / 2, photoSize.height / 2, photoSize, neighbors));
      return;
    }
    addMissedSpine();
  };

  const placeMissedFromPhoto = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!photoSize || !photoFrameRef.current) return;
    const image = photoFrameRef.current.querySelector('img');
    const frame = (image ?? photoFrameRef.current).getBoundingClientRect();
    const point = photoPointFromEvent(event, frame, photoSize);
    if (!point) return;
    const neighbors = items.flatMap((item) => (isUsableBox(item.box, photoSize) ? [item.box] : []));
    addMissedSpine(boxAroundTap(point.x, point.y, photoSize, neighbors));
  };

  const onPhotoPointer = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-spine-box]')) return;
    if (!hasPhoto) return;
    placeMissedFromPhoto(event);
  };

  const matchReadableTitles = async () => {
    if (batchMatchRequest.current) return;
    const controller = new AbortController();
    batchMatchRequest.current = controller;
    setBatchMatching(true);
    setBatchMatchNote('');
    try {
      const matches = await matchLiveReviewWorks(latestItems.current, undefined, controller.signal);
      if (controller.signal.aborted) return;
      const current = latestItems.current;
      const applied = current.filter(item => matches.has(item));
      const editions = applied.filter(item => matches.get(item)?.isbn).length;
      onChange(applyLiveReviewMatches(current, matches));
      setBatchMatchNote(applied.length
        ? `Matched by ISBN · ${editions}. Matched by title and author · ${applied.length - editions}. Check editions before adding.`
        : 'No strong catalog matches. The original reads are unchanged.');
    } finally {
      if (!controller.signal.aborted) {
        batchMatchRequest.current = null;
        setBatchMatching(false);
      }
    }
  };

  const findMatch = async (item: ShelfReviewItem) => {
    const query = `${item.title} ${item.author}`.replace(/\s+/g, ' ').trim();
    const request = ++searchRequest.current;
    setSearching(true);
    setNoteForId(item.id);
    setSearchNote('');
    setMatches([]);
    try {
      const found = searchMatches
        ? await searchMatches(query)
        : await searchShelfMatches(query, fetch, { title: item.title, author: item.author });
      if (searchRequest.current !== request) return;
      setMatches(found);
      setSearchNote(found.length === 0 ? 'No other match. Edit the title, then search again.' : '');
    } catch {
      if (searchRequest.current === request) {
        setSearchNote('Could not search right now. You can still edit the title and author.');
      }
    } finally {
      if (searchRequest.current === request) setSearching(false);
    }
  };

  const applyMatch = (item: ShelfReviewItem, hit: ShelfMetadataHit, fromBarcode = false) => {
    const isbn = fromBarcode ? normalizeToIsbn13(hit.isbn) : validatedCatalogIsbn(hit.isbn);
    update(item.id, {
      title: hit.title,
      author: hit.author,
      isbn,
      pageCount: isbn ? hit.pageCount : 0,
      coverImg: isbn ? hit.thumbnail || '' : '',
      metadataSource: hit.source,
      confidence: isbn ? 0.92 : item.confidence,
      decision: 'accept',
      needsReview: !isbn,
      reviewReason: isbn ? '' : 'Catalog work selected. Scan its ISBN or keep it without a confirmed edition.',
      ...(fromBarcode ? { detectionMethod: 'barcode' as const } : !isbn ? { detectionMethod: 'text-search' as const } : {}),
    });
    clearSearch();
    setBarcodeId(null);
    setNoteForId(item.id);
    setSearchNote(isbn ? 'Match updated.' : 'Title and author updated. Edition not confirmed.');
  };

  return (
    <section className={`${s.panel} ${hasPhoto ? s.panelWide : ''} ${live ? s.livePanel : ''}`} aria-labelledby="shelf-review-heading">
      <div className={s.header}>
        <h2 id="shelf-review-heading" ref={headingRef} tabIndex={-1} className={s.title}>
          Check these books
        </h2>
        <p className={live && items.length ? 'sr-only' : s.lead}>
          {items.length === 0
            ? (hasPhoto ? 'No books left from this photo. Add a missed spine, or scan another photo.' : 'No books left in this review. Add a missed spine, or scan again.')
            : live ? 'Check each match. Only kept books will be added.'
            : `${items.length === 1 ? '1 book' : `${items.length} books`} in this scan. Keep the ones you want. Nothing is saved until you add them.`}
        </p>
        <p className={s.tally} role="status">
          {kept} kept · {skipped} skipped
        </p>
        {onVisionAssistToggle ? (
          <VisionAssistControls
            compact
            enabled={visionAssistEnabled}
            onToggle={onVisionAssistToggle}
            showBoost={showVisionBoost}
            boosting={visionBoosting}
            notice={visionNotice}
            onBoost={onBoostVision}
          />
        ) : null}
        {coverage && (coverage.deferred > 0 || coverage.omitted > 0) && (
          <p className={s.duplicateSummary} role="status">
            {coverage.detected} spine regions detected; {coverage.plannedReads} selected for reading.
            {coverage.deferred > 0 && ` ${coverage.deferred} unread regions shown for manual review.`}
            {coverage.omitted > 0 && ` ${coverage.omitted} additional regions not shown.`}
            {' Scan remaining rows closer in smaller sections.'}
          </p>
        )}
        {duplicates > 0 && (
          <p className={s.duplicateSummary} role="status">
            {addable} to add · {duplicates} duplicate {duplicates === 1 ? 'ISBN will' : 'ISBNs will'} be skipped
          </p>
        )}
        {(matchableCount > 0 || batchMatching || (live && addable > 0)) && (
          <div className={s.reviewTools}>
            {(matchableCount > 0 || batchMatching) && (
              <button type="button" className={s.searchBtn} disabled={batchMatching} onClick={() => void matchReadableTitles()}>
                <Search size={17} aria-hidden />
                {batchMatching ? 'Checking catalog…' : `Check catalog (${Math.min(matchableCount, MAX_REVIEW_MATCHES)})`}
              </button>
            )}
            {live && addable > 0 && (
              <button type="button" className={s.organizeToggle} aria-expanded={organizing}
                aria-label={organizing ? 'Hide shelf and status' : 'Set shelf and reading status'}
                onClick={() => setOrganizing(value => !value)}>
                <SlidersHorizontal size={17} aria-hidden />
                {organizing ? 'Hide options' : 'Organize'}
              </button>
            )}
          </div>
        )}
        {batchMatchNote && <p role="status" className={s.lead}>{batchMatchNote}</p>}
      </div>

      {addable > 0 && (!live || organizing) && (
        <fieldset className={s.batchFields}>
          <legend>Organize books to add</legend>
          <div className={s.batchControls}>
            {shelves.length > 0 && (
              <label>
                Add to shelf
                <select value={batchShelfId} onChange={(event) => setBatchShelfId(event.target.value)}>
                  <option value="">Leave unchanged</option>
                  {shelves.map((shelf) => <option key={shelf.id} value={shelf.id}>{shelf.name}</option>)}
                </select>
              </label>
            )}
            <label>
              Set reading status
              <select value={batchStatus} onChange={(event) => setBatchStatus(event.target.value as BookEntry['status'] | '')}>
                <option value="">Leave unchanged</option>
                {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <button type="button" className={s.choice} disabled={!batchShelf && !batchStatus && !hasBatchLocation} onClick={organizeBooks}>
              Apply to {addable} {addable === 1 ? 'book' : 'books'}
            </button>
          </div>
          <details className={s.locationDetails}>
            <summary>Set physical shelf location</summary>
            <div className={s.batchControls}>
              {([
                ['locationRoom', 'Room'], ['locationCase', 'Bookcase'], ['locationShelf', 'Shelf number or name'],
              ] as const).map(([field, label]) => (
                <label key={field}>{label}
                  <input value={batchLocation[field]} onChange={(event) => setBatchLocation((current) => ({ ...current, [field]: event.target.value }))} />
                </label>
              ))}
            </div>
            <p className={s.note}>Enter any part of the location, then Apply. Blank fields leave previous assignments unchanged. Only books to add are affected.</p>
          </details>
          <p className={s.note}>Existing shelf assignments stay. Skipped and duplicate rows are not changed.</p>
        </fieldset>
      )}

      <div className={s.reviewBody}>
        <div className={s.photoColumn}>
          {hasPhoto ? (
            <div className={s.photoBlock}>
              <div
                ref={photoFrameRef}
                className={s.photoFrame}
                data-testid="shelf-photo-stage"
                onClick={onPhotoPointer}
              >
                <div className={s.photoInner}>
                  <img
                    className={s.photo}
                    src={photoUrl}
                    alt="Captured bookshelf"
                    onLoad={(event) => {
                      const image = event.currentTarget;
                      const width = image.naturalWidth || image.width;
                      const height = image.naturalHeight || image.height;
                      if (width > 0 && height > 0) setPhotoSize({ width, height });
                    }}
                  />
                  {photoSize && hasBoxes ? (
                    <div className={s.overlay} role="group" aria-label="Detected spines on the shelf photo">
                      {items.map((item, index) => {
                        if (!isUsableBox(item.box, photoSize)) return null;
                        const box = boxToPercent(item.box, photoSize);
                        const selected = selectedId === item.id;
                        const skippedBox = item.decision === 'reject';
                        const label = bookLabel(item, index);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-spine-box={item.id}
                            data-testid={`shelf-box-${item.id}`}
                            className={`${s.spineBox} ${selected ? s.spineBoxSelected : ''} ${skippedBox ? s.spineBoxSkipped : ''}`}
                            style={{
                              left: `${box.left}%`,
                              top: `${box.top}%`,
                              width: `${box.width}%`,
                              height: `${box.height}%`,
                            }}
                            aria-pressed={selected}
                            aria-label={`Spine ${index + 1}: ${label}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              revealItem(item.id, true);
                            }}
                          >
                            <span className={s.spineNumber} aria-hidden="true">{index + 1}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
              {!hasBoxes ? (
                <p className={s.fallbackNote} data-testid="shelf-box-fallback">
                  Spine outlines are not available for this scan. Review and edit the list, or add a missed spine.
                </p>
              ) : (
                <p className={s.photoHint}>
                  Tap a numbered spine to edit it, or tap an empty spot to add a book the scan missed.
                </p>
              )}
            </div>
          ) : !live && (
            <p className={s.fallbackNote} data-testid="shelf-photo-fallback">
              This review has no shelf photo to mark up. Use the list to keep, edit, or remove each book.
            </p>
          )}

          <button
            type="button"
            className={s.addMissed}
            onClick={startAddMissed}
          >
            <Plus size={18} aria-hidden />
            Add missed spine
          </button>
          {liveNote ? <p className={s.note} role="status">{liveNote}</p> : null}
        </div>

        <ul className={s.list} data-testid="shelf-review-list">
          {items.map((item, index) => {
            const skippedRow = item.decision === 'reject';
            const editing = editingId === item.id;
            const selected = selectedId === item.id;
            const scanningBarcode = barcodeId === item.id;
            const cover = item.coverImg || (!live && item.previewUrl);
            const inputId = `shelf-${item.id}`;
            const bookName = item.title || 'this book';
            const searchableTitle = normalizeCatalogText(item.title);
            const shelfId = item.shelfIds?.[0] ?? '';
            const { decision: importDecision, possibleEditions } = importPlan[index];
            const duplicate = importDecision === 'in-library' || importDecision === 'in-photo';
            const hint = confidenceHint(item);
            const physicalLocation = formatPhysicalLocation(item);
            const assignedShelves = shelves.filter((shelf) => item.shelfIds?.includes(shelf.id)).map((shelf) => shelf.name);
            const statusLabel = STATUS_OPTIONS.find((option) => option.value === item.status)?.label;
            return (
              <li
                key={item.id}
                ref={(node) => { itemNodes.current[item.id] = node; }}
                className={`${s.card} ${skippedRow ? s.cardSkipped : ''} ${selected ? s.cardSelected : ''}`}
                data-testid={`shelf-review-${item.id}`}
                aria-labelledby={live ? `${inputId}-name` : undefined}
                aria-describedby={live ? `${inputId}-byline ${inputId}-decision` : undefined}
                tabIndex={-1}
              >
                {live ? (
                  <>
                    <div className={s.bookIntro}>
                      <button type="button" className={s.selectBook} aria-pressed={selected}
                        aria-label={`Select detection ${index + 1}, ${bookLabel(item, index)}`}
                        onClick={() => revealItem(item.id, false)}>
                        {cover && <img className={s.cover} src={cover} alt="" loading="lazy" />}
                        <span className={s.spineBadge} aria-hidden="true">{index + 1}</span>
                      </button>
                      <div className={s.copy}>
                        <h3 className={s.bookTitle} id={`${inputId}-name`}>{item.title || 'Untitled'}</h3>
                        <span className={s.author} id={`${inputId}-byline`}>{item.author || 'Unknown author'}</span>
                        {(item.isbn || item.rowIndex) && (
                          <span className={s.identifier}>
                            {[item.isbn && `ISBN ${item.isbn}`, item.rowIndex && `Row ${item.rowIndex}`].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                      <span id={`${inputId}-decision`} className={s.decision}>
                        {duplicate ? <><Copy size={15} aria-hidden /> Duplicate</>
                          : skippedRow ? <><CircleMinus size={15} aria-hidden /> Skipped</>
                          : <><CircleCheck size={15} aria-hidden /> Kept</>}
                      </span>
                    </div>
                    {item.previewUrl && <LiveSpinePreview item={item} index={index} />}
                    {duplicate ? (
                      <span className={s.duplicateSummary}>
                        {importDecision === 'in-library' ? 'ISBN already in library' : 'Same ISBN as an earlier kept spine'}
                      </span>
                    ) : (skippedRow || item.reviewReason && hint === item.reviewReason) && (
                      <span className={s.hint}>{hint}</span>
                    )}
                    {possibleEditions.length > 0 && (
                      <span className={s.duplicateSummary}>Possible other edition in library ({possibleEditions.length}). Keep or skip this copy.</span>
                    )}
                    {physicalLocation && <span className={s.assignment}>{physicalLocation}</span>}
                    {(statusLabel || assignedShelves.length > 0) && (
                      <span className={s.assignment}>{[statusLabel, ...assignedShelves].filter(Boolean).join(' · ')}</span>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    className={s.rowButton}
                    aria-pressed={selected}
                    aria-label={`Show spine ${index + 1}, ${bookLabel(item, index)}, on the photo`}
                    onClick={() => revealItem(item.id, false)}
                  >
                    <span className={s.spineBadge} aria-hidden="true">{index + 1}</span>
                    {cover ? (
                      <img className={s.cover} alt="" src={cover} />
                    ) : (
                      <span className={s.coverFallback} aria-hidden="true">
                        {(item.title || '?').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className={s.copy}>
                      <h3 className={s.bookTitle}>{item.title || 'Untitled'}</h3>
                      <span className={s.author}>{item.author || 'Unknown author'}{item.rowIndex ? ` · Row ${item.rowIndex}` : ''}</span>
                      <span className={s.hint}>{hint}</span>
                      {importDecision === 'in-library' && <span className={s.duplicateSummary}>ISBN already in library</span>}
                      {importDecision === 'in-photo' && <span className={s.duplicateSummary}>Same ISBN as an earlier kept spine</span>}
                      {possibleEditions.length > 0 && (
                        <span className={s.duplicateSummary}>Possible other edition in library ({possibleEditions.length}). Keep or skip this copy.</span>
                      )}
                      {physicalLocation && <span className={s.assignment}>{physicalLocation}</span>}
                      {(statusLabel || assignedShelves.length > 0) && (
                        <span className={s.assignment}>{[statusLabel, ...assignedShelves].filter(Boolean).join(' · ')}</span>
                      )}
                    </span>
                  </button>
                )}

                <div className={s.choices} role="group" aria-label={`Actions for ${item.title || 'this book'}`}>
                  <button
                    type="button"
                    className={`${s.choice} ${item.decision === 'accept' ? s.choiceOn : ''}`}
                    aria-pressed={item.decision === 'accept'}
                    aria-label={`Keep ${bookLabel(item, index)}`}
                    onClick={() => update(item.id, { decision: 'accept' })}
                  >
                    <Check size={18} aria-hidden />
                    Keep
                  </button>
                  <button
                    type="button"
                    className={`${s.choice} ${editing ? s.choiceOn : ''}`}
                    aria-expanded={editing}
                    aria-label={`Edit ${bookLabel(item, index)}`}
                    onClick={() => toggleEdit(item.id)}
                  >
                    <Pencil size={18} aria-hidden />
                    Edit
                  </button>
                  <button
                    type="button"
                    className={`${s.choice} ${skippedRow ? s.choiceSkipOn : ''}`}
                    aria-pressed={skippedRow}
                    aria-label={`Skip ${bookLabel(item, index)}`}
                    onClick={() => {
                      update(item.id, { decision: 'reject' });
                      if (editingId === item.id) toggleEdit(item.id);
                      else if (barcodeId === item.id) setBarcodeId(null);
                    }}
                  >
                    <X size={18} aria-hidden />
                    Skip
                  </button>
                </div>

                <div className={s.bookTools}>
                  {offerIsbnBarcode(item, editing) && !scanningBarcode && (
                    <button
                      type="button"
                      className={s.searchBtn}
                      aria-label={`Scan ISBN barcode for ${bookName}`}
                      onClick={() => openBarcode(item.id)}
                    >
                      <Camera size={18} aria-hidden />
                      {live ? 'Scan ISBN' : 'Scan ISBN barcode'}
                    </button>
                  )}

                  {!editing && !scanningBarcode && item.needsReview && !item.isbn
                    && searchableTitle.length >= 2 && searchableTitle !== 'unknown title' && (
                      <button type="button" className={s.searchBtn}
                        aria-label={`Find catalog match for ${bookName}`}
                        onClick={() => { revealItem(item.id, true); void findMatch(item); }}
                      >
                        <Search size={18} aria-hidden />
                        {live ? 'Match' : 'Find catalog match'}
                      </button>
                    )}
                  <button
                    type="button"
                    className={s.removeBtn}
                    aria-label={`Remove ${item.title || `spine ${index + 1}`}`}
                    onClick={() => removeItem(item.id)}
                  >
                    <Trash2 size={16} aria-hidden />
                    {live ? 'Remove' : 'Remove detection'}
                  </button>
                </div>

                {scanningBarcode && (
                  <IsbnBarcodeFallback
                    bookTitle={bookName}
                    lookupIsbn={lookupIsbn}
                    readBarcode={readBarcode}
                    onClose={() => setBarcodeId(null)}
                    onReplace={(hit) => applyMatch(item, hit, true)}
                  />
                )}

                {noteForId === item.id && searchNote && !editing && !scanningBarcode ? (
                  <p className={s.note} role="status">{searchNote}</p>
                ) : null}

                {editing && (
                  <div className={s.editor}>
                    <div className={s.fields}>
                      <label htmlFor={`${inputId}-title`}>Title</label>
                      <input
                        id={`${inputId}-title`}
                        value={item.title}
                        onChange={(event) => updateIdentity(item.id, { title: event.target.value })}
                      />
                      <label htmlFor={`${inputId}-author`}>Author</label>
                      <input
                        id={`${inputId}-author`}
                        value={item.author}
                        onChange={(event) => updateIdentity(item.id, { author: event.target.value })}
                      />
                      <label htmlFor={`${inputId}-isbn`}>ISBN</label>
                      <input
                        id={`${inputId}-isbn`}
                        value={item.isbn}
                        inputMode="text"
                        spellCheck={false}
                        onChange={(event) => updateIdentity(item.id, { isbn: event.target.value })}
                      />
                      <label htmlFor={`${inputId}-status`}>Status</label>
                      <select
                        id={`${inputId}-status`}
                        value={item.status ?? 'to-read'}
                        onChange={(event) => update(item.id, { status: event.target.value as BookEntry['status'] })}
                      >
                        {STATUS_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                      <label htmlFor={`${inputId}-shelf`}>Shelf</label>
                      <select
                        id={`${inputId}-shelf`}
                        value={shelfId}
                        onChange={(event) => update(item.id, {
                          shelfIds: event.target.value ? [event.target.value] : [],
                        })}
                      >
                        <option value="">No shelf</option>
                        {shelves.map((shelf) => (
                          <option key={shelf.id} value={shelf.id}>{shelf.name}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className={s.searchBtn}
                      onClick={() => { void findMatch(item); }}
                      disabled={searching || item.title.trim().length < 2}
                    >
                      <Search size={18} aria-hidden />
                      {searching ? 'Looking…' : 'Find a different match'}
                    </button>
                    {searchNote ? <p className={s.note} role="status">{searchNote}</p> : null}
                    {matches.length > 0 && (
                      <ul className={s.matchList} aria-label={`Other matches for ${item.title}`}>
                        {matches.map((hit, index) => (
                          <li key={`${hit.source}-${hit.isbn || hit.title}-${hit.author}-${index}`}>
                            <button
                              type="button"
                              className={s.matchBtn}
                              aria-label={`Use ${hit.title} by ${hit.author}`}
                              aria-describedby={`${inputId}-match-evidence-${index}`}
                              onClick={() => applyMatch(item, hit)}
                            >
                              <span className={s.matchTitle}>{hit.title}</span>
                              <span className={s.matchAuthor}>{hit.author}</span>
                              <span id={`${inputId}-match-evidence-${index}`} className={s.matchAuthor}>
                                {hit.match && (
                                  <>
                                    {hit.match.level === 'strong' ? 'Strong match' : hit.match.level === 'possible' ? 'Possible match' : 'Check match'}
                                    {' · '}{hit.match.authorScore !== null && hit.match.authorScore >= 0.92 ? 'Author verified' : 'Author unverified'}
                                    {' · '}{hit.match.sources.length > 1 ? '2 catalogs agree on work' : hit.source === 'google_books' ? 'Google Books' : 'Open Library'}
                                    {' · '}
                                  </>
                                )}
                                {hit.isbn ? `ISBN ${hit.isbn}` : 'Edition not identified'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className={s.actions}>
        <button type="button" className={s.secondary} onClick={onCancel}>
          {live && <Camera size={17} aria-hidden />}
          {live ? 'Back to live scan' : 'Scan another photo'}
        </button>
        <button
          type="button"
          className={s.primary}
          data-testid="shelf-import-btn"
          disabled={addable === 0}
          aria-label={duplicates > 0
            ? `Add ${addable} new ${addable === 1 ? 'book' : 'books'}`
            : kept === 1 ? 'Add all kept, 1 book' : `Add all kept, ${kept} books`}
          onClick={() => onConfirm(items)}
        >
          <Check size={18} aria-hidden />
          {duplicates > 0 ? `Add ${addable} new ${addable === 1 ? 'book' : 'books'}` : live && addable ? `Add ${addable} ${addable === 1 ? 'book' : 'books'}` : 'Add all kept'}
        </button>
      </div>
    </section>
  );
};

export default ShelfScanReview;
