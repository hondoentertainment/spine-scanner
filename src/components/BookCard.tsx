import React, { useState, useEffect, useRef } from 'react';
import LoanReminderPanel from './LoanReminderPanel.tsx';
import { useBookStore } from '../store/useBookStore.ts';
import { useReadingSessionStore } from '../store/useReadingSessionStore.ts';
import { useToast } from './Toast.tsx';
import type { BookEntry } from '../types.ts';
import { ChevronDown, Trash2, ExternalLink, BookOpen, CheckCircle, Clock, XCircle, Pencil, X, Save, Tag, Share2, Square, Play, MapPin } from 'lucide-react';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import { shareBook } from '../utils/shareBook.ts';
import BookCover from './BookCover.tsx';
import { getReadingProgressPercent } from '../utils/bookState.ts';
import { formatPhysicalLocation } from '../utils/physicalLocation.ts';
import LocateOnShelfButton from './LocateOnShelfButton.tsx';
import { HighlightedText, SearchMatchLines } from './SearchHighlight.tsx';
import { formatLentSince, isOnLoan, loanBadgeText } from '../utils/loans.ts';
import StarRating from './StarRating.tsx';
import s from './BookCard.module.css';

export interface BookCardProps {
    book: BookEntry;
    /** Active library search. Matched words are marked, and notes or highlights get a snippet. */
    searchQuery?: string;
    /** @deprecated Prefer `onActivateBookId` so the card can memoize without new closures per row. */
    onClick?: () => void;
    /** Stable handler — avoids per-row inline lambdas in virtualized lists. */
    onActivateBookId?: (id: string) => void;
}

function bookVisualEqual(a: BookEntry, b: BookEntry): boolean {
    return (
        a.id === b.id
        && a.title === b.title
        && a.author === b.author
        && a.status === b.status
        && a.coverImg === b.coverImg
        && a.notes === b.notes
        && a.pageCount === b.pageCount
        && (a.pagesFinished ?? 0) === (b.pagesFinished ?? 0)
        && a.isbn === b.isbn
        && a.needsReview === b.needsReview
        && (a.shelfIds?.join(',') ?? '') === (b.shelfIds?.join(',') ?? '')
        && (a.locationRoom ?? '') === (b.locationRoom ?? '')
        && (a.locationCase ?? '') === (b.locationCase ?? '')
        && (a.locationShelf ?? '') === (b.locationShelf ?? '')
        && (a.lentTo ?? '') === (b.lentTo ?? '')
        && (a.lentAt ?? '') === (b.lentAt ?? '')
        && (a.dueAt ?? '') === (b.dueAt ?? '')
        && (a.returnedAt ?? '') === (b.returnedAt ?? '')
        && (a.loan?.borrowerName ?? '') === (b.loan?.borrowerName ?? '')
        && (a.loan?.dueAt ?? '') === (b.loan?.dueAt ?? '')
        && (a.loan?.lentAt ?? '') === (b.loan?.lentAt ?? '')
        && (a.seriesName ?? '') === (b.seriesName ?? '')
        && (a.rating ?? 0) === (b.rating ?? 0)
        && highlightsEqual(a.highlights, b.highlights)
    );
}

function highlightsEqual(left: string[] | undefined, right: string[] | undefined): boolean {
    if (left === right) return true;
    const a = left ?? [];
    const b = right ?? [];
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
        if (a[index] !== b[index]) return false;
    }
    return true;
}

const BookCardInner: React.FC<BookCardProps> = ({ book, searchQuery = '', onClick, onActivateBookId }) => {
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
    const { activeBookId, startSession, stopSession, cancelSession } = useReadingSessionStore();
    const { toast, confirm } = useToast();
    const shelfAnchorRef = useRef<HTMLDivElement>(null);
    const shelfTriggerRef = useRef<HTMLButtonElement>(null);
    const [editing, setEditing] = useState(false);
    const [showShelfPicker, setShowShelfPicker] = useState(false);
    const [showStopForm, setShowStopForm] = useState(false);
    const [showLendForm, setShowLendForm] = useState(false);
    const [showReminder, setShowReminder] = useState(false);
    const [borrowerName, setBorrowerName] = useState('');
    const [loanDue, setLoanDue] = useState('');
    const [stopPages, setStopPages] = useState(0);
    const [elapsedLabel, setElapsedLabel] = useState('');

    useEffect(() => {
      if (activeBookId !== book.id) return;
      const activeStartMs = useReadingSessionStore.getState().activeStartMs;
      if (activeStartMs === null) return;
      const update = () => {
        const mins = Math.floor((Date.now() - activeStartMs) / 60000);
        setElapsedLabel(`${mins}m`);
      };
      update();
      const id = setInterval(update, 30000);
      return () => clearInterval(id);
    }, [activeBookId, book.id]);

    useEffect(() => {
        if (!showShelfPicker) return;
        const onPointerDown = (ev: MouseEvent) => {
            if (shelfAnchorRef.current?.contains(ev.target as Node)) return;
            setShowShelfPicker(false);
        };
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') {
                setShowShelfPicker(false);
                shelfTriggerRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [showShelfPicker]);
    const [draft, setDraft] = useState({
        title: book.title,
        author: book.author,
        isbn: book.isbn,
        pageCount: book.pageCount,
        coverImg: book.coverImg,
        locationRoom: book.locationRoom ?? '',
        locationCase: book.locationCase ?? '',
        locationShelf: book.locationShelf ?? '',
    });

    const bookShelfIds = book.shelfIds || [];
    const bookShelves = shelves.filter((sh) => bookShelfIds.includes(sh.id));
    const availableShelves = shelves.filter((sh) => !bookShelfIds.includes(sh.id));
    const progressPercent = getReadingProgressPercent(book);
    const progressValue = Math.min(book.pageCount || 0, book.pagesFinished || 0);
    const onLoan = isOnLoan(book);
    const loanBadge = loanBadgeText(book);
    const lentSince = formatLentSince(book);

    const confirmLend = () => {
        const name = borrowerName.trim();
        if (!name) {
            toast('Enter who has this book', 'error');
            return;
        }
        lendBook(book.id, { lentTo: name, dueAt: loanDue || null });
        setBorrowerName('');
        setLoanDue('');
        setShowLendForm(false);
        toast(`Lent to ${name}`, 'success');
    };

    const openCard = () => {
        if (onActivateBookId) onActivateBookId(book.id);
        else onClick?.();
    };

    const statusChips: { status: BookEntry['status']; icon: React.ReactNode; label: string }[] = [
        { status: 'to-read', icon: <Clock size={14} />, label: 'Want to read' },
        { status: 'reading', icon: <BookOpen size={14} />, label: 'Reading' },
        { status: 'read', icon: <CheckCircle size={14} />, label: 'Read' },
        { status: 'dnf', icon: <XCircle size={14} />, label: 'DNF' },
    ];

    const handleEdit = (e: React.MouseEvent) => {
        e.stopPropagation();
        setDraft({
            title: book.title,
            author: book.author,
            isbn: book.isbn,
            pageCount: book.pageCount,
            coverImg: book.coverImg,
            locationRoom: book.locationRoom ?? '',
            locationCase: book.locationCase ?? '',
            locationShelf: book.locationShelf ?? '',
        });
        setEditing(true);
    };

    const handleSave = () => {
        updateBook(book.id, {
            title: draft.title.trim() || book.title,
            author: draft.author.trim() || book.author,
            isbn: draft.isbn.trim() || book.isbn,
            pageCount: draft.pageCount || 0,
            coverImg: draft.coverImg.trim(),
            amazonLink: generateAmazonLink(draft.isbn.trim() || book.isbn),
            locationRoom: draft.locationRoom.trim(),
            locationCase: draft.locationCase.trim(),
            locationShelf: draft.locationShelf.trim(),
        });
        setEditing(false);
        toast('Book updated', 'success');
    };

    const handleCancel = () => setEditing(false);

    const handleRemove = async (e: React.MouseEvent) => {
        e.stopPropagation();
        const yes = await confirm({
            title: 'Remove Book',
            message: `Remove "${book.title}" from your library?`,
            confirmLabel: 'Remove',
            danger: true,
        });
        if (yes) {
            removeBook(book.id);
            toast('Book removed', 'info');
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSave(); }
        if (e.key === 'Escape') handleCancel();
    };

    if (editing) {
        return (
            <div className={`book-card glass ${s.card}`}>
                <div className={s.editHeader}>
                    <span className={s.editLabel}>Edit Book</span>
                    <div className={s.editBtnGroup}>
                        <button onClick={handleSave} aria-label="Save changes" className={s.saveBtn}>
                            <Save size={14} /> Save
                        </button>
                        <button onClick={handleCancel} aria-label="Cancel editing" className={s.cancelBtn}>
                            <X size={14} /> Cancel
                        </button>
                    </div>
                </div>

                <div className={s.editForm} onKeyDown={handleKeyDown}>
                    <div>
                        <div className={s.fieldLabel}>Title</div>
                        <input className={s.input} type="text" aria-label="Title" value={draft.title}
                            onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus />
                    </div>
                    <div>
                        <div className={s.fieldLabel}>Author</div>
                        <input className={s.input} type="text" aria-label="Author" value={draft.author}
                            onChange={(e) => setDraft({ ...draft, author: e.target.value })} />
                    </div>
                    <div className={s.isbnRow}>
                        <div style={{ flex: 1 }}>
                            <div className={s.fieldLabel}>ISBN</div>
                            <input className={s.input} type="text" aria-label="ISBN" value={draft.isbn}
                                onChange={(e) => setDraft({ ...draft, isbn: e.target.value })} />
                        </div>
                        <div style={{ width: '90px' }}>
                            <div className={s.fieldLabel}>Pages</div>
                            <input className={s.input} type="number" aria-label="Pages" value={draft.pageCount || ''}
                                onChange={(e) => setDraft({ ...draft, pageCount: parseInt(e.target.value) || 0 })} min={0} />
                        </div>
                    </div>
                    <div>
                        <div className={s.fieldLabel}>Cover Image URL</div>
                        <input className={s.input} type="url" aria-label="Cover Image URL" value={draft.coverImg}
                            onChange={(e) => setDraft({ ...draft, coverImg: e.target.value })} placeholder="https://..." />
                    </div>
                    <fieldset className={s.locationFields}>
                        <legend className={s.fieldLabel}>Shelf location</legend>
                        <label className={s.locationField}>
                            <span className={s.fieldLabel}>Room</span>
                            <input className={s.input} type="text" aria-label="Location room" value={draft.locationRoom}
                                onChange={(e) => setDraft({ ...draft, locationRoom: e.target.value })} placeholder="Study" />
                        </label>
                        <label className={s.locationField}>
                            <span className={s.fieldLabel}>Case</span>
                            <input className={s.input} type="text" aria-label="Location case" value={draft.locationCase}
                                onChange={(e) => setDraft({ ...draft, locationCase: e.target.value })} placeholder="Oak" />
                        </label>
                        <label className={s.locationField}>
                            <span className={s.fieldLabel}>Shelf</span>
                            <input className={s.input} type="text" aria-label="Location shelf" value={draft.locationShelf}
                                onChange={(e) => setDraft({ ...draft, locationShelf: e.target.value })} placeholder="2" />
                        </label>
                        <button type="button" onClick={handleSave} className={s.saveLocationBtn}>
                            <Save size={14} /> Save location
                        </button>
                    </fieldset>
                    {draft.coverImg && (
                        <div className={s.coverPreview}>
                            <img src={draft.coverImg} alt="Cover preview" className={s.coverPreviewImg}
                                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                        </div>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className={`book-card glass ${s.card}`}>
            <button type="button" className={s.openBtn} onClick={openCard}>
            <span className={s.cardInner}>
                <BookCover
                    coverImg={book.coverImg}
                    title={book.title}
                    author={book.author}
                    alt=""
                    className={s.coverImg}
                    loading="lazy"
                    decoding="async"
                    fetchPriority="low"
                />
                <span className={s.info}>
                    <span className={s.bookTitle}>
                        <HighlightedText text={book.title} query={searchQuery} />
                    </span>
                    <span className={s.bookAuthor}>
                        <HighlightedText text={book.author} query={searchQuery} />
                    </span>
                    {book.rating != null && (
                        <span className={s.ratingLine}>
                            <StarRating value={book.rating} readOnly size={13} label={`Rating for ${book.title}`} />
                        </span>
                    )}
                    {formatPhysicalLocation(book) && (
                        <span className={s.locationLine}>
                            <MapPin size={12} aria-hidden />
                            <span>
                                <HighlightedText text={formatPhysicalLocation(book)} query={searchQuery} />
                            </span>
                        </span>
                    )}
                    <SearchMatchLines book={book} query={searchQuery} />
                    {(onLoan || loanBadge) && (
                        <span className={s.loanLine}>
                            <span>
                                <HighlightedText text={lentSince} query={searchQuery} />
                            </span>
                            {loanBadge && (
                                <span className={`${s.loanBadge} ${loanBadge === 'Overdue' ? s.loanBadgeOverdue : ''}`}>
                                    {loanBadge}
                                </span>
                            )}
                        </span>
                    )}
                </span>
            </span>
            </button>
            <LocateOnShelfButton book={book} />
            {/* Shelf chips */}
            {(shelves.length > 0 || bookShelves.length > 0) && <div className={s.shelfRow} onClick={(e) => e.stopPropagation()}>
                {bookShelves.map((shelf) => (
                    <span key={shelf.id} className={s.shelfChip}
                          style={{ borderInlineStartColor: shelf.color }}>
                        {shelf.name}
                        <button onClick={() => unassignShelf(book.id, shelf.id)}
                                aria-label={`Remove from ${shelf.name}`}
                                className={s.chipRemove}>
                            <X size={10} />
                        </button>
                    </span>
                ))}
                {availableShelves.length > 0 && (
                    <div ref={shelfAnchorRef} className={s.shelfPickerWrap}>
                        <button
                            ref={shelfTriggerRef}
                            type="button"
                            onClick={() => setShowShelfPicker(!showShelfPicker)}
                            aria-label="Add to shelf"
                            aria-expanded={showShelfPicker}
                            className={s.shelfPickerBtn}
                        >
                            <Tag size={14} aria-hidden /> Shelf
                        </button>
                        {showShelfPicker && availableShelves.length > 0 && (
                            <div className={s.shelfPickerDrop} role="listbox" aria-label="Choose shelf">
                                {availableShelves.map((shelf) => (
                                    <button
                                        key={shelf.id}
                                        type="button"
                                        onClick={() => { assignShelf(book.id, shelf.id); setShowShelfPicker(false); }}
                                        className={s.shelfPickerItem}
                                    >
                                        <span className={s.shelfDot} style={{ background: shelf.color }} />
                                        {shelf.name}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>}

            <div className={s.statusRow} role="group" aria-label={`Reading status for ${book.title}`} onClick={(e) => e.stopPropagation()}>
                {statusChips.map(({ status, icon, label }) => (
                    <button key={status} onClick={() => updateBookStatus(book.id, status)}
                        className={`status-badge ${book.status === status ? `status-${status}` : ''} ${s.statusBtn}`}
                        title={label} aria-label={`Set status to ${label}`} aria-pressed={book.status === status}>
                        {icon}
                        <span>{status === 'to-read' ? 'To read' : label}</span>
                    </button>
                ))}
            </div>

            {(book.status === 'reading' || activeBookId === book.id) && (
              <div className={s.sessionRow} onClick={(e) => e.stopPropagation()}>
                {activeBookId === book.id ? (
                  showStopForm ? (
                    <div className={s.stopForm}>
                      <input
                        type="number"
                        min={0}
                        value={stopPages}
                        onChange={(e) => setStopPages(Math.max(0, parseInt(e.target.value, 10) || 0))}
                        className={s.stopInput}
                        placeholder="Pages read"
                        autoFocus
                      />
                      <button
                        type="button"
                        className={s.stopConfirmBtn}
                        onClick={() => {
                          stopSession(book.id, stopPages);
                          setShowStopForm(false);
                          setStopPages(0);
                          toast('Session logged', 'success');
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className={s.cancelBtn}
                        onClick={() => { cancelSession(); setShowStopForm(false); setStopPages(0); }}
                      >
                        Discard
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={s.stopBtn}
                      onClick={() => setShowStopForm(true)}
                    >
                      <Square size={12} /> Stop {elapsedLabel && <span className={s.elapsed}>{elapsedLabel}</span>}
                    </button>
                  )
                ) : activeBookId !== null ? (
                  <button type="button" className={s.startBtn} disabled title="Another session is active">
                    <Play size={12} /> Start session
                  </button>
                ) : (
                  <button
                    type="button"
                    className={s.startBtn}
                    onClick={() => startSession(book.id)}
                  >
                    <Play size={12} /> Start session
                  </button>
                )}
              </div>
            )}

            <details className={s.more}>
                <summary className={s.moreSummary}>Notes and links <ChevronDown size={15} aria-hidden /></summary>
                <div className={s.links}>
                        {generateAmazonLink(book.isbn) && (
                            <a href={generateAmazonLink(book.isbn)} target="_blank" rel="noopener noreferrer"
                               className={`glass ${s.amazonBtn}`} onClick={(e) => e.stopPropagation()}>
                                <ExternalLink size={12} /> Amazon
                            </a>
                        )}
                        <button type="button" onClick={async (e) => {
                            e.stopPropagation();
                            const ok = await shareBook(book.isbn, book.title, book.author, () => toast('Link copied to clipboard', 'success'));
                            if (!ok) toast('Could not share', 'error');
                        }} className={`glass ${s.amazonBtn}`}
                            aria-label={`Share ${book.title}`} title="Share book">
                            <Share2 size={12} /> Share
                        </button>
                </div>

            <div className={s.progressBlock} onClick={(e) => e.stopPropagation()}>
                <div className={s.progressHeader}>
                    <span>Progress</span>
                    <span>{progressPercent}%</span>
                </div>
                <div className={s.progressTrack}>
                    <span className={s.progressFill} style={{ width: `${progressPercent}%` }} />
                </div>
                <div className={s.quickActions}>
                    <button type="button" className={s.quickBtn} onClick={() => updateBookStatus(book.id, 'reading')}>
                        Start
                    </button>
                    <button
                        type="button"
                        className={s.quickBtn}
                        onClick={() => updateReadingProgress(book.id, progressValue + 25)}
                    >
                        +25 pages
                    </button>
                    <button type="button" className={s.quickBtn} onClick={() => updateBookStatus(book.id, 'read')}>
                        Finish
                    </button>
                    {book.needsReview && (
                        <button type="button" className={s.quickBtn} onClick={() => markNeedsReview(book.id, false)}>
                            Resolve review
                        </button>
                    )}
                </div>
            </div>

            <textarea aria-label={`Notes for ${book.title}`} placeholder="Add your notes or quotes..." value={book.notes}
                onChange={(e) => updateBookNotes(book.id, e.target.value)}
                className={`glass ${s.notes}`}
                onClick={(e) => e.stopPropagation()} />
            </details>

            <div className={s.cardFooter}>
                <div className={s.loanRow} onClick={(e) => e.stopPropagation()}>
                    {onLoan ? (
                        <>
                            <button
                                type="button"
                                className={s.quickBtn}
                                aria-label={`Remind borrower about ${book.title}`}
                                aria-expanded={showReminder}
                                onClick={() => setShowReminder((open) => !open)}
                            >
                                Remind
                            </button>
                            <button
                                type="button"
                                className={s.quickBtn}
                                aria-label={`Mark ${book.title} returned`}
                                onClick={() => {
                                    markBookReturned(book.id);
                                    setShowReminder(false);
                                    toast('Marked as returned', 'success');
                                }}
                            >
                                Mark returned
                            </button>
                            {showReminder && (
                                <LoanReminderPanel book={book} onClose={() => setShowReminder(false)} />
                            )}
                        </>
                    ) : showLendForm ? (
                        <>
                            <input
                                type="text"
                                value={borrowerName}
                                onChange={(event) => setBorrowerName(event.target.value)}
                                placeholder="Who has it?"
                                aria-label={`Borrower for ${book.title}`}
                                className={s.loanInput}
                            />
                            <input
                                type="date"
                                value={loanDue}
                                onChange={(event) => setLoanDue(event.target.value)}
                                aria-label={`Due date for ${book.title}`}
                                className={s.loanInput}
                            />
                            <button type="button" className={s.quickBtn} aria-label={`Confirm lend ${book.title}`} onClick={confirmLend}>
                                Lend book
                            </button>
                            <button type="button" className={s.quickBtn} onClick={() => setShowLendForm(false)}>
                                Cancel
                            </button>
                        </>
                    ) : (
                        <button type="button" className={s.quickBtn} aria-label={`Lend ${book.title}`} onClick={() => setShowLendForm(true)}>
                            Lend
                        </button>
                    )}
                </div>
                <div className={s.actionsRow} onClick={(e) => e.stopPropagation()}>
                    <button onClick={handleEdit} aria-label={`Edit ${book.title}`} className={s.editBtn}>
                        <Pencil size={14} /> Edit
                    </button>
                    <button onClick={handleRemove} aria-label={`Remove ${book.title} from library`} className={s.removeBtn}>
                        <Trash2 size={14} /> Remove
                    </button>
                </div>
            </div>
        </div>
    );
};

const BookCard = React.memo(BookCardInner, (prev, next) => {
    if (prev.onClick !== next.onClick) return false;
    if (prev.onActivateBookId !== next.onActivateBookId) return false;
    if ((prev.searchQuery ?? '') !== (next.searchQuery ?? '')) return false;
    return bookVisualEqual(prev.book, next.book);
});

export default BookCard;
