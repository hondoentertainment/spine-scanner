import React, { useState, useEffect, useRef } from 'react';
import { useBookStore } from '../store/useBookStore.ts';
import { useReadingSessionStore } from '../store/useReadingSessionStore.ts';
import { useToast } from './Toast.tsx';
import { useFocusTrap } from '../hooks/useFocusTrap.ts';
import { useSwipeToDismiss } from '../hooks/useSwipeToDismiss.ts';
import { useBookLookup } from '../hooks/useBookLookup.ts';
import type { BookEntry, UserEditedFields } from '../types.ts';
import { METADATA_SOURCE_LABEL } from '../types.ts';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import BookCover from './BookCover.tsx';
import CoverPhotoControls from './CoverPhotoControls.tsx';
import { shareBook } from '../utils/shareBook.ts';
import HideFromShareSwitch from './HideFromShareSwitch.tsx';
import { applyShareHideChange } from '../sharing/shareHide.ts';
import { isBookPhotoOnly } from '../utils/libraryUtils.ts';
import { getReadingProgressPercent } from '../utils/bookState.ts';
import { formatLocaleDate } from '../utils/formatDate.ts';
import { formatLentSince, formatLoanDue, isLoanOverdue, isOnLoan, returnedLoans } from '../utils/loans.ts';
import LoanReminderPanel from './LoanReminderPanel.tsx';
import { formatPhysicalLocation, hasPhysicalLocation } from '../utils/physicalLocation.ts';
import LocateOnShelfButton from './LocateOnShelfButton.tsx';
import StarRating from './StarRating.tsx';
import {
  X, ExternalLink, BookOpen, CheckCircle, Clock, XCircle,
  Pencil, Save, Tag, Trash2, Share2, RefreshCw, AlertTriangle, MapPin
} from 'lucide-react';
import styles from './BookDetail.module.css';

interface BookDetailProps {
  book: BookEntry;
  onClose: () => void;
}

const statusLabels: Record<BookEntry['status'], string> = {
  'to-read': 'Want to read',
  reading: 'Reading',
  read: 'Read',
  dnf: 'Did Not Finish',
};

const statusShort: Record<BookEntry['status'], string> = {
  'to-read': 'To read',
  reading: 'Reading',
  read: 'Read',
  dnf: 'DNF',
};

const statusIcons: Record<BookEntry['status'], React.ReactNode> = {
  'to-read': <Clock size={16} />,
  reading: <BookOpen size={16} />,
  read: <CheckCircle size={16} />,
  dnf: <XCircle size={16} />,
};

const sourceLabels: Record<string, string> = {
  google_books: 'Google Books',
  open_library: 'Open Library',
  manual: 'Manual entry',
};

const BookDetail: React.FC<BookDetailProps> = ({ book, onClose }) => {
  const {
    updateBook,
    updateBookStatus,
    updateBookNotes,
    updateReadingProgress,
    markNeedsReview,
    removeBook,
    shelves,
    assignShelf,
    unassignShelf,
    lendBook,
    markBookReturned,
  } = useBookStore();
  const { sessions: allSessions, addSession, removeSession, sessionsForBook, stats } = useReadingSessionStore();
  const { toast, confirm } = useToast();
  const { lookupByIsbn, loading: lookupLoading } = useBookLookup();
  const focusTrapRef = useFocusTrap<HTMLDivElement>();
  const shelfAnchorRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const swipeHandlers = useSwipeToDismiss(onClose, {
    isAtTop: () => (scrollBodyRef.current?.scrollTop ?? 0) === 0,
  });
  const [editing, setEditing] = useState(false);
  const [showShelfPicker, setShowShelfPicker] = useState(false);
  const [draft, setDraft] = useState({
    title: book.title,
    author: book.author,
    isbn: book.isbn,
    pageCount: book.pageCount,
    coverImg: book.coverImg,
    seriesName: book.seriesName ?? '',
    seriesIndex: book.seriesIndex != null ? String(book.seriesIndex) : '',
    locationRoom: book.locationRoom ?? '',
    locationCase: book.locationCase ?? '',
    locationShelf: book.locationShelf ?? '',
  });

  const storedBook = useBookStore((state) => state.books.find((entry) => entry.id === book.id));
  const liveRating = storedBook ? storedBook.rating : book.rating;
  const bookShelfIds = book.shelfIds || [];
  const bookShelves = shelves.filter((s) => bookShelfIds.includes(s.id));
  const availableShelves = shelves.filter((s) => !bookShelfIds.includes(s.id));
  const liveBook = storedBook ?? book;
  const progressPercent = getReadingProgressPercent(book);
  const progressValue = book.pagesFinished || 0;

  const bookSessions = sessionsForBook(book.id);
  const bookStats = stats(book.id);
  const showSessionSection =
    book.status === 'reading' || book.status === 'read';

  const todayKey = (() => {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  })();

  const [borrowerName, setBorrowerName] = useState('');
  const [loanDue, setLoanDue] = useState('');
  const [showReminder, setShowReminder] = useState(false);
  const [showLogForm, setShowLogForm] = useState(false);
  const [logDate, setLogDate] = useState(todayKey);
  const [logDuration, setLogDuration] = useState(30);
  const [logPages, setLogPages] = useState(0);

  const handleLend = () => {
    const name = borrowerName.trim();
    if (!name) {
      toast('Enter who has this book', 'error');
      return;
    }
    lendBook(book.id, { lentTo: name, dueAt: loanDue || null });
    setBorrowerName('');
    setLoanDue('');
    toast(`Lent to ${name}`, 'success');
  };

  const handleReturn = () => {
    markBookReturned(book.id);
    setShowReminder(false);
    toast('Marked as returned', 'success');
  };

  const pastLoans = returnedLoans(book);

  const handleAddSession = () => {
    if (!logDate) {
      toast('Please select a date', 'error');
      return;
    }
    addSession({
      id: crypto.randomUUID(),
      bookId: book.id,
      durationMin: Math.max(1, logDuration),
      pagesRead: Math.max(0, logPages),
      date: logDate,
    });
    setShowLogForm(false);
    setLogDate(todayKey);
    setLogDuration(30);
    setLogPages(0);
    toast('Session logged', 'success');
  };

  // suppress unused warning from allSessions subscription (ensures reactivity)
  void allSessions;

  const handleEdit = () => {
    setDraft({
      title: book.title,
      author: book.author,
      isbn: book.isbn,
      pageCount: book.pageCount,
      coverImg: book.coverImg,
      seriesName: book.seriesName ?? '',
      seriesIndex: book.seriesIndex != null ? String(book.seriesIndex) : '',
      locationRoom: book.locationRoom ?? '',
      locationCase: book.locationCase ?? '',
      locationShelf: book.locationShelf ?? '',
    });
    setEditing(true);
  };

  const handleSave = () => {
    const idxRaw = draft.seriesIndex.trim();
    const parsedIdx = idxRaw === '' ? undefined : Number(idxRaw);
    const nextTitle = draft.title.trim() || book.title;
    const nextAuthor = draft.author.trim() || book.author;
    const nextPageCount = draft.pageCount || 0;
    const nextCover = draft.coverImg.trim();

    // Mark fields as user-edited so a subsequent metadata refresh leaves them alone.
    const edited: UserEditedFields = { ...(book.userEditedFields ?? {}) };
    if (nextTitle !== book.title) edited.title = true;
    if (nextAuthor !== book.author) edited.author = true;
    if (nextPageCount !== book.pageCount) edited.pageCount = true;
    if (nextCover !== book.coverImg) edited.coverImg = true;

    updateBook(book.id, {
      title: nextTitle,
      author: nextAuthor,
      isbn: draft.isbn.trim() || book.isbn,
      pageCount: nextPageCount,
      coverImg: nextCover,
      amazonLink: generateAmazonLink(draft.isbn.trim() || book.isbn),
      seriesName: draft.seriesName.trim(),
      seriesIndex: parsedIdx !== undefined && Number.isFinite(parsedIdx) ? parsedIdx : null,
      locationRoom: draft.locationRoom.trim(),
      locationCase: draft.locationCase.trim(),
      locationShelf: draft.locationShelf.trim(),
      userEditedFields: edited,
    });
    setEditing(false);
    toast('Book updated', 'success');
  };

  const handleRefreshMetadata = async () => {
    if (isBookPhotoOnly(book)) {
      toast('Photo-only entries have no ISBN to refresh.', 'info');
      return;
    }
    const meta = await lookupByIsbn(book.isbn);
    if (!meta) {
      toast('No metadata found for that ISBN.', 'error');
      return;
    }
    const edited = book.userEditedFields ?? {};
    const updates: Partial<BookEntry> = { metadataSource: meta.source };
    if (!edited.title && meta.title) updates.title = meta.title;
    if (!edited.author && meta.authors.length) updates.author = meta.authors.join(', ');
    if (!edited.pageCount && meta.pageCount) updates.pageCount = meta.pageCount;
    if (!edited.coverImg && meta.thumbnail) updates.coverImg = meta.thumbnail;
    updateBook(book.id, updates);
    const protectedFields = (Object.keys(edited) as (keyof UserEditedFields)[]).filter(k => edited[k]);
    if (protectedFields.length > 0) {
      toast(`Metadata refreshed from ${METADATA_SOURCE_LABEL[meta.source]}. Kept your edits to: ${protectedFields.join(', ')}.`, 'success');
    } else {
      toast(`Metadata refreshed from ${METADATA_SOURCE_LABEL[meta.source]}.`, 'success');
    }
  };

  const persistCoverPhoto = (coverImg: string) => {
    updateBook(book.id, {
      coverImg,
      userEditedFields: { ...(book.userEditedFields ?? {}), coverImg: true },
    });
    setDraft((current) => ({ ...current, coverImg }));
    toast('Cover photo saved on this device', 'success');
  };

  const clearOwnCoverPhoto = () => {
    const edited = { ...(book.userEditedFields ?? {}) };
    delete edited.coverImg;
    updateBook(book.id, {
      coverImg: '',
      userEditedFields: edited,
    });
    setDraft((current) => ({ ...current, coverImg: '' }));
    toast('Cover photo removed', 'info');
  };

  const handleCancel = () => setEditing(false);

  const handleRemove = async () => {
    const yes = await confirm({
      title: 'Remove Book',
      message: `Remove "${book.title}" from your library? This cannot be undone.`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (yes) {
      removeBook(book.id);
      onClose();
      toast('Book removed', 'info');
    }
  };

  useEffect(() => {
    if (!showShelfPicker) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (shelfAnchorRef.current?.contains(ev.target as Node)) return;
      setShowShelfPicker(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [showShelfPicker]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSave();
    }
    if (e.key === 'Escape') {
      if (showShelfPicker) {
        e.stopPropagation();
        setShowShelfPicker(false);
        return;
      }
      if (editing) handleCancel();
      else onClose();
    }
  };

  return (
    <div className={styles.overlay} onClick={onClose} role="dialog" aria-modal="true" aria-label={`Details for ${book.title}`}>
      <div ref={focusTrapRef} className={styles.modal} onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown} {...swipeHandlers}>
        <button onClick={onClose} className={styles.closeBtn} aria-label="Close detail view">
          <X size={20} />
        </button>

        {/* Actions */}
        <div className={styles.actions}>
          {!editing && (
            <button onClick={handleEdit} className={styles.editBtn}>
              <Pencil size={14} /> Edit Details
            </button>
          )}
          {!editing && !isBookPhotoOnly(book) && (
            <button
              onClick={handleRefreshMetadata}
              className={styles.refreshBtn}
              disabled={lookupLoading}
              aria-label="Refresh metadata from APIs"
            >
              <RefreshCw size={14} /> Refresh
            </button>
          )}
          <button onClick={handleRemove} className={styles.removeBtn}>
            <Trash2 size={14} /> Remove
          </button>
        </div>

        <div ref={scrollBodyRef} className={styles.scrollBody}>
          {editing ? (
            <div className={styles.editTop}>
              <BookCover
                coverImg={draft.coverImg || book.coverImg}
                title={draft.title || book.title}
                author={draft.author || book.author}
                alt=""
                className={styles.coverSmall}
              />
              <div className={styles.editFields}>
                <label className={styles.label} htmlFor={`book-title-${book.id}`}>Title</label>
                <input
                  id={`book-title-${book.id}`}
                  className={styles.input}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  autoFocus
                />
                <label className={styles.label} htmlFor={`book-author-${book.id}`}>Author</label>
                <input
                  id={`book-author-${book.id}`}
                  className={styles.input}
                  value={draft.author}
                  onChange={(e) => setDraft({ ...draft, author: e.target.value })}
                />
                <div className={styles.row}>
                  <div style={{ flex: 1 }}>
                    <label className={styles.label} htmlFor={`book-isbn-${book.id}`}>ISBN</label>
                    <input
                      id={`book-isbn-${book.id}`}
                      className={styles.input}
                      value={draft.isbn}
                      onChange={(e) => setDraft({ ...draft, isbn: e.target.value })}
                    />
                  </div>
                  <div style={{ width: '90px' }}>
                    <label className={styles.label} htmlFor={`book-pages-${book.id}`}>Pages</label>
                    <input
                      id={`book-pages-${book.id}`}
                      className={styles.input}
                      type="number"
                      value={draft.pageCount || ''}
                      onChange={(e) => setDraft({ ...draft, pageCount: parseInt(e.target.value) || 0 })}
                      min={0}
                    />
                  </div>
                </div>
                <div className={styles.row}>
                  <div style={{ flex: 1 }}>
                    <label className={styles.label} htmlFor={`book-series-${book.id}`}>Series</label>
                    <input
                      id={`book-series-${book.id}`}
                      className={styles.input}
                      value={draft.seriesName}
                      onChange={(e) => setDraft({ ...draft, seriesName: e.target.value })}
                      placeholder="Optional"
                    />
                  </div>
                  <div style={{ width: '90px' }}>
                    <label className={styles.label} htmlFor={`book-volume-${book.id}`}>Vol.#</label>
                    <input
                      id={`book-volume-${book.id}`}
                      className={styles.input}
                      inputMode="decimal"
                      value={draft.seriesIndex}
                      onChange={(e) => setDraft({ ...draft, seriesIndex: e.target.value })}
                      placeholder="—"
                    />
                  </div>
                </div>
                <fieldset className={styles.locationFields}>
                  <legend className={styles.label}>Shelf location</legend>
                  <label className={styles.locationField} htmlFor={`location-room-${book.id}`}>Room</label>
                  <input
                    id={`location-room-${book.id}`}
                    className={styles.input}
                    aria-label="Location room"
                    value={draft.locationRoom}
                    onChange={(e) => setDraft({ ...draft, locationRoom: e.target.value })}
                    placeholder="Study"
                  />
                  <label className={styles.locationField} htmlFor={`location-case-${book.id}`}>Case</label>
                  <input
                    id={`location-case-${book.id}`}
                    className={styles.input}
                    aria-label="Location case"
                    value={draft.locationCase}
                    onChange={(e) => setDraft({ ...draft, locationCase: e.target.value })}
                    placeholder="Oak"
                  />
                  <label className={styles.locationField} htmlFor={`location-shelf-${book.id}`}>Shelf</label>
                  <input
                    id={`location-shelf-${book.id}`}
                    className={styles.input}
                    aria-label="Location shelf"
                    value={draft.locationShelf}
                    onChange={(e) => setDraft({ ...draft, locationShelf: e.target.value })}
                    placeholder="2"
                  />
                </fieldset>
                <CoverPhotoControls
                  coverImg={draft.coverImg || book.coverImg}
                  onCoverPhoto={persistCoverPhoto}
                  onClearOwnPhoto={clearOwnCoverPhoto}
                  onError={(message) => toast(message, 'error')}
                />
                <label className={styles.label} htmlFor={`book-cover-${book.id}`}>Cover URL</label>
                <input
                  id={`book-cover-${book.id}`}
                  className={styles.input}
                  type="url"
                  value={draft.coverImg.startsWith('data:') ? '' : draft.coverImg}
                  onChange={(e) => setDraft({ ...draft, coverImg: e.target.value })}
                  placeholder="https://..."
                />
                {book.status === 'reading' && (
                  <div className={styles.pagesReadRow}>
                    <label className={styles.label} htmlFor={`pages-read-${book.id}`}>Pages read</label>
                    <input
                      id={`pages-read-${book.id}`}
                      className={styles.input}
                      type="number"
                      min={0}
                      max={book.pageCount || undefined}
                      value={progressValue || ''}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        if (!Number.isNaN(val)) updateReadingProgress(book.id, val);
                      }}
                    />
                  </div>
                )}
                <div className={styles.editActions}>
                  <button onClick={handleSave} className={styles.saveBtn}>
                    <Save size={14} /> Save
                  </button>
                  <button onClick={handleCancel} className={styles.cancelBtn}>
                    <X size={14} /> Cancel
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {isOnLoan(book) && (
                <p className={`${styles.loanBanner} ${isLoanOverdue(book) ? styles.loanBannerOverdue : ''}`} role="status">
                  <strong>{isLoanOverdue(book) ? 'Overdue' : 'Lent out'}</strong>
                  <span>{formatLentSince(book)}{formatLoanDue(book) ? ` · ${formatLoanDue(book)}` : ''}</span>
                </p>
              )}
              <div className={styles.bookIntro}>
                <div className={styles.coverHero}>
                  <BookCover
                    coverImg={book.coverImg}
                    title={book.title}
                    author={book.author}
                    alt={book.title}
                    className={styles.coverHeroImg}
                  />
                </div>
                <div className={styles.metaBelow}>
                  <h2 className={styles.title}>{book.title}</h2>
                  <p className={styles.author}>{book.author}</p>
                  {(book.seriesName || book.seriesIndex != null) && (
                    <p className={styles.seriesLine}>
                      {book.seriesName}
                      {book.seriesName && book.seriesIndex != null ? ' · ' : ''}
                      {book.seriesIndex != null ? `Book ${book.seriesIndex}` : ''}
                    </p>
                  )}
                  {formatPhysicalLocation(book) && (
                    <p className={styles.locationLine}>
                      <MapPin size={13} aria-hidden />
                      <span>{formatPhysicalLocation(book)}</span>
                    </p>
                  )}
                  {hasPhysicalLocation(liveBook) && (
                    <LocateOnShelfButton book={liveBook} onBeforeNavigate={onClose} />
                  )}
                  <div className={styles.details}>
                    {!isBookPhotoOnly(book) && <span>ISBN: {book.isbn}</span>}
                    {book.pageCount > 0 && <span>{book.pageCount} pages</span>}
                    <span>Added {formatLocaleDate(book.dateAdded)}</span>
                    {book.startedAt && <span>Started {formatLocaleDate(book.startedAt)}</span>}
                    {book.finishedAt && <span>Finished {formatLocaleDate(book.finishedAt)}</span>}
                    {book.metadataSource && (
                      <span className={styles.sourceBadge}>
                        via {sourceLabels[book.metadataSource] ?? book.metadataSource}
                      </span>
                    )}
                  </div>
                  {book.metadataConflicts && book.metadataConflicts.length > 0 && (
                    <div className={styles.conflictWarning} role="status" aria-label="Metadata conflict">
                      <AlertTriangle size={13} />
                      <span>Sources disagree on {book.metadataConflicts.map(c => c.field).join(', ')}</span>
                    </div>
                  )}
                  {book.status === 'reading' && book.pageCount > 0 && (
                    <p className={styles.progressLine}>
                      {progressValue} of {book.pageCount} pages ({progressPercent}%)
                    </p>
                  )}
                </div>
              </div>
            </>
          )}

          <div className={styles.stickyStatus}>
            <div className={styles.statusRow} role="group" aria-label="Reading status">
              {(['to-read', 'reading', 'read', 'dnf'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => updateBookStatus(book.id, st)}
                  className={styles.statusBtn}
                  aria-pressed={book.status === st}
                  aria-label={`Set status to ${statusLabels[st]}`}
                >
                  {statusIcons[st]}
                  <span className={styles.statusLabel}>{statusShort[st]}</span>
                </button>
              ))}
            </div>
          </div>

        <div className={styles.progressSection}>
          <div className={styles.progressHeader}>
            <strong>Reading progress</strong>
            <span>{progressPercent}% complete</span>
          </div>
          <div className={styles.progressTrack}>
            <span className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
          </div>
          <div className={styles.progressMeta}>
            <span>{book.pageCount > 0 ? `${progressValue} / ${book.pageCount} complete` : `${progressValue} logged`}</span>
            {book.lastProgressAt && <span>Updated {formatLocaleDate(book.lastProgressAt)}</span>}
          </div>
          <div className={styles.progressActions}>
            <button type="button" className={styles.quickBtn} onClick={() => updateBookStatus(book.id, 'reading')}>
              Start reading
            </button>
            <button type="button" className={styles.quickBtn} onClick={() => updateReadingProgress(book.id, progressValue + 25)}>
              {book.pageCount > 0 ? '+25 pages' : 'Log progress'}
            </button>
            <button type="button" className={styles.quickBtn} onClick={() => updateBookStatus(book.id, 'read')}>
              Finish book
            </button>
            <button type="button" className={styles.quickBtn} onClick={() => updateBookStatus(book.id, 'dnf')}>
              Mark DNF
            </button>
            {book.needsReview && (
              <button type="button" className={styles.quickBtn} onClick={() => markNeedsReview(book.id, false)}>
                Resolve review
              </button>
            )}
          </div>
        </div>

        {/* Shelf chips */}
        <div className={styles.shelves}>
          {bookShelves.map((shelf) => (
            <span key={shelf.id} className={styles.shelfChip} style={{ borderInlineStartColor: shelf.color }}>
              {shelf.name}
              <button onClick={() => unassignShelf(book.id, shelf.id)} className={styles.chipRemove}
                aria-label={`Remove from ${shelf.name}`}>
                <X size={10} />
              </button>
            </span>
          ))}
          {availableShelves.length > 0 && (
            <div ref={shelfAnchorRef}>
              <button
                type="button"
                onClick={() => setShowShelfPicker(!showShelfPicker)}
                className={styles.addShelfBtn}
                aria-label="Add to shelf"
                aria-expanded={showShelfPicker}
              >
                <Tag size={12} /> + Shelf
              </button>
              {showShelfPicker && availableShelves.length > 0 && (
                <div className={styles.shelfPicker} role="listbox" aria-label="Choose shelf">
                  {availableShelves.map((shelf) => (
                    <button
                      key={shelf.id}
                      type="button"
                      onClick={() => { assignShelf(book.id, shelf.id); setShowShelfPicker(false); }}
                      className={styles.shelfOption}
                      aria-label={`Add to ${shelf.name}`}
                    >
                      <span className={styles.shelfDot} style={{ background: shelf.color }} />
                      {shelf.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className={styles.progressSection}>
          <div className={styles.progressHeader}>
            <strong>Loan</strong>
            {isOnLoan(book) && isLoanOverdue(book) && <span className={styles.overdueBadge}>Overdue</span>}
            {isOnLoan(book) && !isLoanOverdue(book) && (book.dueAt || book.loan?.dueAt) && <span>{formatLoanDue(book)}</span>}
          </div>
          {isOnLoan(book) ? (
            <div className={styles.loanOpen}>
              <span>{formatLentSince(book)}</span>
              <div className={styles.loanActions}>
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-label={`Remind borrower about ${book.title}`}
                  aria-expanded={showReminder}
                  onClick={() => setShowReminder((open) => !open)}
                >
                  Remind
                </button>
                <button type="button" className={styles.quickBtn} onClick={handleReturn}>
                  Mark returned
                </button>
              </div>
              {showReminder && (
                <LoanReminderPanel book={book} onClose={() => setShowReminder(false)} />
              )}
            </div>
          ) : (
            <div className={styles.progressActions}>
              <input
                type="text"
                value={borrowerName}
                onChange={(event) => setBorrowerName(event.target.value)}
                placeholder="Who has it?"
                aria-label="Borrower name"
                className={styles.quickBtn}
              />
              <input
                type="date"
                value={loanDue}
                onChange={(event) => setLoanDue(event.target.value)}
                aria-label="Loan due date"
                className={styles.quickBtn}
              />
              <button type="button" className={styles.quickBtn} onClick={handleLend}>
                Lend book
              </button>
            </div>
          )}
          {pastLoans.length > 0 && (
            <ul className={styles.loanHistory}>
              {pastLoans.map((entry) => (
                <li key={`${entry.lentAt}-${entry.returnedAt}-${entry.lentTo}`}>
                  Returned from {entry.lentTo} on {formatLocaleDate(entry.returnedAt) || 'an unknown date'}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Reading sessions */}
        {showSessionSection && (
          <div className={styles.sessionsSection}>
            <div className={styles.sectionHeader}>
              <strong className={styles.sectionTitle}>Reading sessions</strong>
            </div>
            <div className={styles.statsRow}>
              <span>{bookStats.totalSessions} sessions</span>
              <span>{bookStats.avgPagesPerHour} pg/hr avg</span>
              <span>Longest: {bookStats.longestSessionMin}m</span>
              <span>This week: {bookStats.sessionsThisWeek}</span>
            </div>
            <div className={styles.sessionList}>
              {[...bookSessions].reverse().map((session) => (
                <div key={session.id} className={styles.sessionItem}>
                  <span className={styles.sessionDate}>{session.date}</span>
                  <span className={styles.sessionDuration}>{session.durationMin}m</span>
                  <span className={styles.sessionPages}>{session.pagesRead > 0 ? `${session.pagesRead} pg` : '—'}</span>
                  <button
                    type="button"
                    className={styles.sessionRemoveBtn}
                    aria-label="Remove session"
                    onClick={() => removeSession(session.id)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
            {showLogForm ? (
              <div className={styles.logForm}>
                <input
                  type="date"
                  aria-label="Session date"
                  value={logDate}
                  onChange={(e) => setLogDate(e.target.value)}
                  className={styles.input}
                />
                <div className={styles.row}>
                  <div style={{ flex: 1 }}>
                    <label className={styles.label} htmlFor={`book-duration-${book.id}`}>Duration (min)</label>
                    <input
                      id={`book-duration-${book.id}`}
                      type="number"
                      min={1}
                      value={logDuration}
                      onChange={(e) => setLogDuration(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className={styles.input}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label className={styles.label} htmlFor={`book-session-pages-${book.id}`}>Pages read</label>
                    <input
                      id={`book-session-pages-${book.id}`}
                      type="number"
                      min={0}
                      value={logPages}
                      onChange={(e) => setLogPages(Math.max(0, parseInt(e.target.value, 10) || 0))}
                      className={styles.input}
                    />
                  </div>
                </div>
                <div className={styles.editActions}>
                  <button type="button" onClick={handleAddSession} className={styles.saveBtn}>
                    <Save size={14} /> Save
                  </button>
                  <button type="button" onClick={() => setShowLogForm(false)} className={styles.cancelBtn}>
                    <X size={14} /> Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className={styles.logSessionBtn} onClick={() => setShowLogForm(true)}>
                + Log session
              </button>
            )}
          </div>
        )}

        <div className={styles.ratingRow}>
          <span className={styles.label}>Your rating</span>
          <StarRating
            value={liveRating}
            label={`Rating for ${book.title}`}
            onChange={(rating) => updateBook(book.id, { rating: rating ?? null })}
          />
        </div>

        {!editing && (
          <div className={styles.bookTools}>
            <CoverPhotoControls
              coverImg={book.coverImg}
              onCoverPhoto={persistCoverPhoto}
              onClearOwnPhoto={clearOwnCoverPhoto}
              onError={(message) => toast(message, 'error')}
            />
            <div className={styles.hideShare}>
              <HideFromShareSwitch
                title={liveBook.title}
                hidden={liveBook.hideFromShare === true}
                onChange={(hidden) => {
                  void applyShareHideChange({ hidden, ownedBook: liveBook }).then((result) => {
                    if (result.message) toast(result.message, result.revoked ? 'warning' : 'error');
                  });
                }}
              />
            </div>
            <div className={styles.linkRow}>
              {generateAmazonLink(book.isbn) && (
                <a
                  href={generateAmazonLink(book.isbn)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.amazonLink}
                >
                  <ExternalLink size={12} /> View on Amazon
                </a>
              )}
              <button
                type="button"
                onClick={async () => {
                  const ok = await shareBook(book.isbn, book.title, book.author, () => toast('Link copied to clipboard', 'success'));
                  if (!ok) toast('Could not share', 'error');
                }}
                className={styles.shareBtn}
                aria-label={`Share ${book.title}`}
              >
                <Share2 size={12} /> Share
              </button>
            </div>
            {!isBookPhotoOnly(book) && (
              <div className={styles.sourceRow}>
                {book.metadataSource && (
                  <span
                    className={styles.sourceBadge}
                    title={`Metadata from ${METADATA_SOURCE_LABEL[book.metadataSource]}`}
                    aria-label={`Metadata source: ${METADATA_SOURCE_LABEL[book.metadataSource]}`}
                  >
                    {METADATA_SOURCE_LABEL[book.metadataSource]}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleRefreshMetadata}
                  disabled={lookupLoading}
                  className={styles.refreshBtn}
                  aria-label="Refresh metadata from provider"
                >
                  <RefreshCw size={12} /> {lookupLoading ? 'Refreshing…' : 'Refresh metadata'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Notes */}
        <textarea
          aria-label="Book notes"
          placeholder="Add your notes or quotes..."
          value={book.notes}
          onChange={(e) => updateBookNotes(book.id, e.target.value)}
          className={styles.notes}
        />

        <label className={styles.highlightsLabel} htmlFor={`highlights-${book.id}`}>
          Highlights & quotes
        </label>
        <textarea
          id={`highlights-${book.id}`}
          placeholder="One quote or highlight per paragraph (blank line between entries)..."
          value={(book.highlights ?? []).join('\n\n')}
          onChange={(e) => {
            const parts = e.target.value.split(/\n\n+/).map((s) => s.trim()).filter(Boolean);
            updateBook(book.id, { highlights: parts });
          }}
          className={styles.highlights}
        />

        </div>
      </div>
    </div>
  );
};

export default BookDetail;
