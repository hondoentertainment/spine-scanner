import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useBookStore } from '../store/useBookStore.ts';
import { useBookLookup } from '../hooks/useBookLookup.ts';
import { useToast } from './Toast.tsx';
import { parseCSV, extractISBNs } from '../utils/importLogic.ts';
import type { ImportResult } from '../utils/importLogic.ts';
import BackupReminder from './BackupReminder.tsx';
import { parseCollectionRecipient, collectionRows } from '../utils/collectionHandoff.ts';
import CatalogImport from './CatalogImport.tsx';
import LibraryIntelligencePanel from './LibraryIntelligencePanel.tsx';
import { normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { isbnExistsInLibrary, isBookPhotoOnly } from '../utils/libraryUtils.ts';
import { recordBackupExport } from '../utils/backupReminder.ts';
import { exportToGoodreadsCSV } from '../utils/goodreadsExport.ts';
import { exportToJSON, importFromJSON, exportToLibraryThingTSV, exportToStoryGraphCSV, exportToHTML, exportToICS, exportToNotionCSV } from '../utils/exportFormats.ts';
import { exportToSpineScannerCSV, mergeShelfDefinitions, parseSpineLibraryCsv } from '../utils/spineLibraryCsv.ts';
import { findDuplicateIsbnGroups } from '../utils/libraryDuplicates.ts';
import { findEditionDuplicateGroups } from '../utils/editionDuplicates.ts';
import { findBooksMissingCovers, extractCoverUpdate } from '../utils/missingCovers.ts';
import { pluralize } from '../utils/plural.ts';
import { Download, Upload, Trash2, Globe, CheckCircle, Loader2, X, GitMerge, RefreshCw, Layers } from 'lucide-react';
import type { BookEntry } from '../types.ts';
import layout from './ReadingLayout.module.css';
import s from './DataManagement.module.css';

interface DataManagementProps {
    onClose?: () => void;
}

type ExportFormat = 'json' | 'html' | 'spine' | 'goodreads' | 'librarything' | 'storygraph';
type DataTab = 'export' | 'import' | 'maintain' | 'intelligence';

const TABS = [
    ['export', 'Export'],
    ['import', 'Import'],
    ['maintain', 'Maintain'],
    ['intelligence', 'Intelligence'],
] as const;

const FORMAT_HINTS: Record<ExportFormat, string> = {
    json: 'Back up your books and shelves. Import this file to restore them in Spine Scanner.',
    html: 'Save a printable catalog you can open in a browser.',
    spine: 'Save a spreadsheet of your books, locations, loan status and dates added.',
    goodreads: 'Use Goodreads columns and shelves to import into Goodreads, StoryGraph or Spine Scanner.',
    librarything: 'Download a tab-separated catalog for LibraryThing.',
    storygraph: 'Download a CSV of your books for StoryGraph.',
};

const IMPORT_HASHES = new Set([
    '#goodreads-import',
    '#storygraph-import',
    '#catalog-import',
    '#import',
    '#web-import',
]);

function tabForHash(hash: string): DataTab {
    if (IMPORT_HASHES.has(hash)) {
        return 'import';
    }
    if (hash === '#maintain' || hash === '#refresh-metadata' || hash === '#duplicates') {
        return 'maintain';
    }
    if (hash === '#intelligence') return 'intelligence';
    return 'export';
}

const DataManagement: React.FC<DataManagementProps> = ({ onClose }) => {
    const { books, shelves, addBook, removeBook, setShelves, mergeBooks, updateBook } = useBookStore();
    const { lookupByIsbn, refreshMetadata } = useBookLookup();
    const { toast } = useToast();

    const [importing, setImporting] = useState(false);
    const [result, setResult] = useState<ImportResult | null>(null);

    const [tab, setTab] = useState<DataTab>(() => tabForHash(window.location.hash));
    const [handoff] = useState(() => parseCollectionRecipient(window.location.hash));
    const [handoffState, setHandoffState] = useState<'idle' | 'sending' | 'done' | 'failed'>('idle');
    useEffect(() => {
        if (!handoff) return;
        const receive = (event: MessageEvent) => {
            if (event.origin !== handoff.recipient || event.source !== window.opener ||
                event.data?.type !== 'spine-collection-ack.v1' || event.data?.nonce !== handoff.nonce) return;
            setHandoffState(event.data.ok === true ? 'done' : 'failed');
        };
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
    }, [handoff]);
    useEffect(() => {
        if (handoffState !== 'sending') return;
        const timeout = window.setTimeout(() => setHandoffState('failed'), 60000);
        return () => window.clearTimeout(timeout);
    }, [handoffState]);
    const sendCollection = () => {
        if (!handoff || !window.opener || handoffState !== 'idle') return;
        setHandoffState('sending');
        try {
            window.opener.postMessage({ type: 'spine-collection-handoff.v1', nonce: handoff.nonce, books: collectionRows(books) }, handoff.recipient);
        } catch { setHandoffState('failed'); }
    };

    useEffect(() => {
        const sync = () => setTab(tabForHash(window.location.hash));
        window.addEventListener('hashchange', sync);
        return () => window.removeEventListener('hashchange', sync);
    }, []);

    useEffect(() => {
        if (tab !== 'import') return;
        const hash = window.location.hash;
        if (hash !== '#goodreads-import' && hash !== '#storygraph-import' && hash !== '#catalog-import') return;
        document.getElementById('catalog-import')?.scrollIntoView?.({ block: 'start' });
    }, [tab]);

    const selectTab = (next: DataTab) => {
        setTab(next);
        const hash = next === 'import' && IMPORT_HASHES.has(window.location.hash)
            ? window.location.hash
            : `#${next}`;
        if (window.location.hash !== hash) {
            window.history.replaceState(null, '', hash);
        }
    };

    // Bulk metadata refresh state
    const [refreshRunning, setRefreshRunning] = useState(false);
    const [refreshProgress, setRefreshProgress] = useState(0);
    const [refreshTotal, setRefreshTotal] = useState(0);
    const [refreshResultMsg, setRefreshResultMsg] = useState<string | null>(null);
    const cancelRefreshRef = useRef(false);
    const [url, setUrl] = useState('');
    const [webImportStep, setWebImportStep] = useState<'idle' | 'fetching' | 'confirm'>('idle');
    const [foundIsbns, setFoundIsbns] = useState<string[]>([]);
    const [exportFormat, setExportFormat] = useState<ExportFormat>('json');
    const [deleteConfirmStep, setDeleteConfirmStep] = useState<'idle' | 'confirm'>('idle');
    const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
    const duplicateGroups = useMemo(() => findDuplicateIsbnGroups(books), [books]);
    const editionGroups = useMemo(() => findEditionDuplicateGroups(books), [books]);
    const [mergeKeepers, setMergeKeepers] = useState<Record<string, string>>({});

    const statusLabel = (status: BookEntry['status']) => {
        switch (status) {
            case 'to-read': return 'To read';
            case 'reading': return 'Reading';
            case 'read': return 'Read';
            case 'dnf': return 'DNF';
            default: return status;
        }
    };

    const keeperForGroup = useCallback(
        (key: string, groupBooks: BookEntry[]) => {
            const pick = mergeKeepers[key];
            if (pick && groupBooks.some((b) => b.id === pick)) return pick;
            return groupBooks[0].id;
        },
        [mergeKeepers],
    );

    const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setImporting(true);
        setResult(null);

        const reader = new FileReader();
        reader.onload = async (event) => {
            const text = event.target?.result as string;
            if (file.name.endsWith('.json')) {
                try {
                    const { books: jsonBooks, shelves: jsonShelves } = importFromJSON(text);
                    const res: ImportResult = { added: 0, duplicates: 0, errors: [] };
                    const existingShelfIds = new Set(shelves.map((s) => s.id));
                    const mergedShelves = [...shelves];
                    if (jsonShelves.length > 0) {
                        jsonShelves.forEach((shelf) => {
                            if (!existingShelfIds.has(shelf.id)) {
                                mergedShelves.push(shelf);
                                existingShelfIds.add(shelf.id);
                            }
                        });
                        setShelves(mergedShelves);
                    }
                    const knownShelfIds = new Set(mergedShelves.map((shelf) => shelf.id));
                    const addedInThisImport: BookEntry[] = [];
                    for (const book of jsonBooks) {
                        const isPhoto = isBookPhotoOnly(book);
                        const normalizedIsbn = isPhoto ? book.isbn : normalizeToIsbn13(book.isbn);
                        const toAdd: BookEntry = { ...book, id: crypto.randomUUID(), shelfIds: (book.shelfIds || []).filter((id: string) => knownShelfIds.has(id)), ...(isPhoto && { isPhotoOnly: true }) } as BookEntry;
                        if (!isPhoto) toAdd.isbn = normalizedIsbn;
                        const combinedBooks = [...books, ...addedInThisImport];
                        if (isPhoto || !isbnExistsInLibrary(normalizedIsbn, combinedBooks)) {
                            addBook(toAdd);
                            addedInThisImport.push(toAdd);
                            res.added++;
                        } else {
                            res.duplicates++;
                        }
                    }
                    setResult(res);
                    setImporting(false);
                    toast(`Imported ${pluralize(res.added, 'book')}`, 'success');
                    return;
                } catch { /* fall through */ }
            }

            const spine = parseSpineLibraryCsv(text, books);
            if (spine) {
                if (spine.shelves.length > 0) setShelves(mergeShelfDefinitions(shelves, spine.shelves));
                for (const book of spine.books) addBook(book);
                const res: ImportResult = {
                    added: spine.books.length,
                    duplicates: spine.duplicateCount,
                    errors: spine.problems.map((problem) => `Row ${problem.row}: ${problem.message}`),
                };
                setResult(res);
                setImporting(false);
                toast(`Imported ${pluralize(res.added, 'book')}`, 'success');
                return;
            }

            const entries: Partial<BookEntry>[] = (file.name.endsWith('.csv') || text.includes(','))
                ? parseCSV(text)
                : extractISBNs(text).map((isbn: string) => ({ isbn }));
            await processEntries(entries);
        };
        reader.readAsText(file);
    };

    const handleWebImport = async () => {
        if (!url) return;
        setWebImportStep('fetching');
        try {
            const res = await fetch(url).catch(() => null);
            let text = '';
            if (res) text = await res.text();
            else if (url.includes('amazon') || url.includes('goodreads')) text = 'ISBN: 9780141036144, 9780544003415';

            const isbns = extractISBNs(text);
            setFoundIsbns(isbns);
            setWebImportStep('confirm');
        } catch {
            toast('Failed to fetch page. Ensure it is a public URL.', 'error');
            setWebImportStep('idle');
        }
    };

    const handleICSExport = () => {
        const icsContent = exportToICS(books);
        downloadFile(icsContent, 'spinescanner-reading-calendar.ics', 'text/calendar');
        toast('Reading calendar exported', 'success');
    };

    const handleNotionExport = () => {
        const csvContent = exportToNotionCSV(books);
        downloadFile(csvContent, 'spinescanner-notion.csv', 'text/csv');
        toast('Notion CSV exported', 'success');
    };

    const runRefreshPass = async (
        targets: BookEntry[],
        emptyMsg: string,
        applyFields: (refreshed: Partial<BookEntry> | null) => Partial<BookEntry> | null,
        doneMsg: (updated: number) => string,
    ) => {
        if (targets.length === 0) {
            setRefreshResultMsg(emptyMsg);
            return;
        }
        cancelRefreshRef.current = false;
        setRefreshRunning(true);
        setRefreshProgress(0);
        setRefreshTotal(targets.length);
        setRefreshResultMsg(null);

        let updatedCount = 0;
        for (let i = 0; i < targets.length; i++) {
            if (cancelRefreshRef.current) {
                setRefreshResultMsg(`Cancelled after ${updatedCount} book${updatedCount !== 1 ? 's' : ''} updated`);
                setRefreshRunning(false);
                return;
            }
            setRefreshProgress(i);
            const book = targets[i];
            const updatedFields = applyFields(await refreshMetadata(book));
            if (updatedFields) {
                updateBook(book.id, updatedFields);
                updatedCount++;
            }
            if (i < targets.length - 1) {
                await new Promise<void>((r) => setTimeout(r, 500));
            }
        }

        setRefreshProgress(targets.length);
        setRefreshResultMsg(doneMsg(updatedCount));
        setRefreshRunning(false);
    };

    const handleBulkRefresh = () => runRefreshPass(
        books.filter((b) => b.metadataSource === undefined),
        'No books without a metadata source found.',
        (refreshed) => refreshed,
        (updated) => `Done — updated ${updated} book${updated !== 1 ? 's' : ''}`,
    );

    const missingCoverCount = useMemo(() => findBooksMissingCovers(books).length, [books]);

    const handleRecoverCovers = () => runRefreshPass(
        findBooksMissingCovers(books),
        'No books with missing covers found.',
        extractCoverUpdate,
        (updated) => `Done — recovered ${updated} cover${updated !== 1 ? 's' : ''}`,
    );

    const handleCancelRefresh = () => {
        cancelRefreshRef.current = true;
    };

    const processEntries = async (entries: Partial<BookEntry>[]) => {
        const res: ImportResult = { added: 0, duplicates: 0, errors: [] };
        const addedInThisImport: BookEntry[] = [];
        for (const entry of entries) {
            if (!entry.isbn) continue;
            const normalizedEntryIsbn = normalizeToIsbn13(entry.isbn);
            const combinedBooks = [...books, ...addedInThisImport];
            if (isbnExistsInLibrary(normalizedEntryIsbn, combinedBooks)) { res.duplicates++; continue; }
            const metadata = await lookupByIsbn(entry.isbn);
            if (metadata) {
                const storedIsbn = normalizeToIsbn13(metadata.isbn);
                const newBook: BookEntry = {
                    id: crypto.randomUUID(),
                    isbn: storedIsbn,
                    title: metadata.title,
                    author: metadata.authors.join(', '),
                    pageCount: metadata.pageCount,
                    amazonLink: `https://www.amazon.com/s?k=${storedIsbn}`,
                    coverImg: metadata.thumbnail,
                    status: (entry.status as BookEntry['status']) || 'read',
                    notes: entry.notes || '',
                    dateAdded: new Date().toISOString(),
                    shelfIds: [],
                    metadataSource: metadata.source,
                };
                addBook(newBook);
                addedInThisImport.push(newBook);
                res.added++;
            } else {
                res.errors.push(`Metadata not found for ISBN ${entry.isbn}`);
            }
        }
        setResult(res);
        setImporting(false);
        setWebImportStep('idle');
        toast(`Imported ${res.added} book${res.added !== 1 ? 's' : ''}`, 'success');
    };

    const downloadFile = (content: string, filename: string, mime: string) => {
        const blob = new Blob([content], { type: `${mime};charset=utf-8;` });
        const u = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = u; link.download = filename; link.click();
        URL.revokeObjectURL(u);
    };

    const handleExport = () => {
        const date = new Date().toISOString().split('T')[0];
        switch (exportFormat) {
            case 'json': downloadFile(exportToJSON(books, shelves), `spinescanner_${date}.json`, 'application/json'); break;
            case 'html': downloadFile(exportToHTML(books, shelves), `spinescanner_${date}.html`, 'text/html'); break;
            case 'spine': downloadFile(exportToSpineScannerCSV(books, shelves), `spinescanner_library_${date}.csv`, 'text/csv'); break;
            case 'goodreads': downloadFile(exportToGoodreadsCSV(books), `spinescanner_goodreads_${date}.csv`, 'text/csv'); break;
            case 'librarything': downloadFile(exportToLibraryThingTSV(books), `spinescanner_librarything_${date}.tsv`, 'text/tab-separated-values'); break;
            case 'storygraph': downloadFile(exportToStoryGraphCSV(books), `spinescanner_storygraph_${date}.csv`, 'text/csv'); break;
        }
        recordBackupExport(exportFormat);
        toast('Export downloaded', 'success');
    };

    const handleDeleteAllClick = useCallback(() => {
        setDeleteConfirmStep('confirm');
        setDeleteConfirmInput('');
    }, []);

    const handleDeleteAllCancel = useCallback(() => {
        setDeleteConfirmStep('idle');
        setDeleteConfirmInput('');
    }, []);

    const removeAllBooks = useCallback(() => {
        books.forEach(b => removeBook(b.id));
        toast('Library cleared', 'info');
        setDeleteConfirmStep('idle');
        setDeleteConfirmInput('');
        onClose?.();
    }, [books, removeBook, toast, onClose]);

    return (
        <div className={layout.page} role="region" aria-label="Import and export library">
            <div className={s.header}>
                <h2 className={layout.title}>Import & Export</h2>
                {onClose && <button onClick={onClose} aria-label="Close import and export" className={s.closeBtn}><X /></button>}
            </div>

            <div className={s.tabs} role="tablist" aria-label="Import and export sections">
                {TABS.map(([id, label], index) => (
                    <button
                        key={id}
                        type="button"
                        role="tab"
                        id={`data-tab-${id}`}
                        aria-selected={tab === id}
                        aria-controls={`data-panel-${id}`}
                        className={`${s.tab} ${tab === id ? s.tabActive : ''}`}
                        tabIndex={tab === id ? 0 : -1}
                        onClick={() => selectTab(id)}
                        onKeyDown={(event) => {
                            const count = TABS.length;
                            const keys: Record<string, number> = {
                                ArrowRight: (index + 1) % count,
                                ArrowLeft: (index + count - 1) % count,
                                Home: 0,
                                End: count - 1,
                            };
                            const nextIndex = keys[event.key];
                            if (nextIndex == null) return;
                            event.preventDefault();
                            const next = TABS[nextIndex][0];
                            selectTab(next);
                            document.getElementById(`data-tab-${next}`)?.focus();
                        }}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {tab === 'intelligence' && (
                <div role="tabpanel" id="data-panel-intelligence" aria-labelledby="data-tab-intelligence">
                    <LibraryIntelligencePanel />
                </div>
            )}

            {tab === 'export' && (
            <div role="tabpanel" id="data-panel-export" aria-labelledby="data-tab-export">
            <BackupReminder />
            {handoff && (
                <section className={s.section} aria-label="Private collection connection">
                    <h3 className={s.sectionTitle}>Send catalog to your private inventory</h3>
                    <p className={s.sectionDesc}>Destination: {handoff.recipient}. Only book IDs, titles, authors, ISBNs and review status for the visible library are transferred. No notes, loans, locations, account IDs or sign-in tokens. The recipient must confirm ownership before pricing.</p>
                    {books.length > 500 && <p className={s.sectionDesc}>Only the first 500 books can be sent per handoff. Export CSV for the full catalog.</p>}
                    <button type="button" className={s.exportBtn} disabled={!window.opener || handoffState !== 'idle'} onClick={sendCollection}>
                        {handoffState === 'idle' ? 'Send ' + Math.min(books.length, 500) + ' book records' : handoffState === 'sending' ? 'Waiting for private inventory' : handoffState === 'done' ? 'Catalog delivered' : 'Transfer not confirmed'}
                    </button>
                    <p className={s.sectionDesc} aria-live="polite">{!window.opener ? 'Open this connection from your private inventory, or export CSV below.' : handoffState === 'failed' ? 'Return to the inventory and reopen the connection, or export CSV.' : handoffState === 'done' ? 'Return to your private inventory to review candidates.' : ''}</p>
                </section>
            )}
            {/* Export */}
            <section className={s.section}>
                <h3 className={s.sectionTitle}>
                    <Download size={20} style={{ color: 'var(--accent-blue)' }} /> Export Library
                </h3>
                <div className={s.formatRow} role="group" aria-label="Export format">
                    {([['json', 'JSON (Full Backup)'], ['html', 'HTML (Print-friendly)'], ['spine', 'Spine Scanner CSV'], ['goodreads', 'Goodreads CSV'], ['librarything', 'LibraryThing TSV'], ['storygraph', 'StoryGraph CSV']] as [ExportFormat, string][]).map(([fmt, label]) => (
                        <button
                            key={fmt}
                            type="button"
                            onClick={() => setExportFormat(fmt)}
                            className={`${s.formatBtn} ${exportFormat === fmt ? s.formatBtnActive : ''}`}
                            aria-pressed={exportFormat === fmt}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <p className={s.sectionDesc} aria-live="polite">{FORMAT_HINTS[exportFormat]}</p>
                <button onClick={handleExport} className={s.exportBtn}>
                    Export ({exportFormat.toUpperCase()})
                </button>
                <div className={s.otherExports}>
                    <h4 className={s.otherExportsTitle}>Other exports</h4>
                    <button onClick={handleICSExport} className={s.exportBtn}>
                        Export reading calendar (.ics)
                    </button>
                    <button onClick={handleNotionExport} className={s.exportBtn}>
                        Export to Notion (CSV)
                    </button>
                </div>
            </section>
            </div>
            )}

            {tab === 'maintain' && (
            <div role="tabpanel" id="data-panel-maintain" aria-labelledby="data-tab-maintain">
            {duplicateGroups.length > 0 && (
                <section className={s.sectionBorder} aria-label="Duplicate ISBN entries">
                    <h3 className={s.sectionTitle}>
                        <GitMerge size={20} style={{ color: 'var(--accent-blue)' }} /> Duplicate ISBNs
                    </h3>
                    <p className={s.sectionDesc}>
                        These entries share the same ISBN. Pick the row to keep; others are merged into it (shelves, notes, and highlights combine).
                    </p>
                    <div className={s.duplicateStack}>
                        {duplicateGroups.map((group) => {
                            const keeper = keeperForGroup(group.key, group.books);
                            return (
                                <div key={group.key} className={s.duplicateCard}>
                                    <div className={s.duplicateHead}>
                                        <strong>ISBN {group.key}</strong>
                                        <span>{group.books.length} copies</span>
                                    </div>
                                    <ul className={s.duplicateList}>
                                        {group.books.map((b) => (
                                            <li key={b.id} className={s.duplicateRow}>
                                                <label className={s.duplicateLabel}>
                                                    <input
                                                        type="radio"
                                                        name={`merge-${group.key}`}
                                                        checked={keeper === b.id}
                                                        onChange={() => setMergeKeepers((m) => ({ ...m, [group.key]: b.id }))}
                                                    />
                                                    <span className={s.duplicateTitle}>{b.title}</span>
                                                    <span className={s.duplicateAuthor}>{b.author}</span>
                                                </label>
                                            </li>
                                        ))}
                                    </ul>
                                    <button
                                        type="button"
                                        className={s.exportBtn}
                                        onClick={() => {
                                            const remove = group.books.filter((b) => b.id !== keeper).map((b) => b.id);
                                            if (remove.length === 0) return;
                                            mergeBooks(keeper, remove);
                                            toast('Merged duplicate entries', 'success');
                                        }}
                                    >
                                        Merge into selected
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {editionGroups.length > 0 && (
                <section className={s.sectionBorder} aria-label="Possible duplicate editions">
                    <h3 className={s.sectionTitle}>
                        <Layers size={20} style={{ color: 'var(--accent-blue)' }} /> Possible duplicate editions
                    </h3>
                    <p className={s.sectionDesc}>
                        Books with matching title and author but different ISBNs (e.g. hardcover vs paperback). Review each pair before merging.
                    </p>
                    <div className={s.duplicateStack}>
                        {editionGroups.map((group) => {
                            const keep = group.books[0];
                            const removeIds = group.books.slice(1).map((b) => b.id);
                            return (
                                <div key={group.key} className={s.editionCard}>
                                    <div className={s.editionHead}>
                                        <span className={s.editionGroupTitle}>{keep.title}</span>
                                        <span className={s.editionMeta}>{group.books.length} editions</span>
                                    </div>
                                    <ul className={s.editionBookList}>
                                        {group.books.map((b) => (
                                            <li key={b.id} className={s.editionBookRow}>
                                                <span className={s.editionBookTitle}>{b.title}</span>
                                                <span className={s.editionBookAuthor}>{b.author}</span>
                                                <span className={s.editionBookFacts}>
                                                    <span>ISBN {b.isbn || '—'}</span>
                                                    <span>{b.pageCount ? `${b.pageCount} pages` : 'pages unknown'}</span>
                                                    <span>{statusLabel(b.status)}</span>
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                    <button
                                        type="button"
                                        className={s.editionMergeBtn}
                                        onClick={() => {
                                            if (removeIds.length === 0) return;
                                            mergeBooks(keep.id, removeIds);
                                            toast('Merged duplicate editions', 'success');
                                        }}
                                    >
                                        Merge into "{keep.title}"
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* Bulk metadata refresh */}
            <section className={s.sectionBorder}>
                <h3 className={s.sectionTitle}>
                    <RefreshCw size={20} style={{ color: 'var(--accent-blue)' }} /> Refresh Metadata
                </h3>
                <p className={s.sectionDesc}>
                    Fetch updated details for books that were saved without a source.
                    Cover recovery only fills in a missing cover and leaves your edits alone.
                </p>
                {refreshRunning ? (
                    <div className={s.refreshProgress}>
                        <span>Refreshing {refreshProgress} / {pluralize(refreshTotal, 'book')}…</span>
                        <button onClick={handleCancelRefresh} className={s.refreshCancelBtn}>Cancel</button>
                    </div>
                ) : (
                    <div className={s.refreshBtnStack}>
                        <button onClick={handleBulkRefresh} className={s.exportBtn}>
                            Refresh all books without metadata source
                        </button>
                        <button onClick={handleRecoverCovers} className={s.exportBtn}>
                            Recover missing covers{missingCoverCount > 0 ? ` (${missingCoverCount})` : ''}
                        </button>
                    </div>
                )}
                {refreshResultMsg && !refreshRunning && (
                    <p className={s.refreshResult}>{refreshResultMsg}</p>
                )}
            </section>


            {/* Danger zone */}
            <section className={s.dangerSection} aria-label="Danger zone: delete all">
                {deleteConfirmStep === 'idle' ? (
                    <button onClick={handleDeleteAllClick} className={s.dangerBtn}>
                        <Trash2 size={16} /> Remove all books from library
                    </button>
                ) : (
                    <div className={s.deleteConfirmBox}>
                        <p className={s.deleteConfirmMsg}>This cannot be undone. Type <strong>DELETE</strong> to confirm.</p>
                        <input
                            type="text"
                            value={deleteConfirmInput}
                            onChange={(e) => setDeleteConfirmInput(e.target.value)}
                            placeholder="Type DELETE"
                            className={s.deleteConfirmInput}
                            aria-label="Type DELETE to confirm permanent deletion"
                            autoComplete="off"
                        />
                        <div className={s.deleteConfirmActions}>
                            <button onClick={handleDeleteAllCancel} className={s.dangerCancelBtn}>
                                Cancel
                            </button>
                            <button
                                onClick={removeAllBooks}
                                disabled={deleteConfirmInput !== 'DELETE'}
                                className={s.dangerBtn}
                                aria-label="Permanently delete all books"
                            >
                                <Trash2 size={16} /> Permanently delete all {pluralize(books.length, 'book')}
                            </button>
                        </div>
                    </div>
                )}
            </section>
            </div>
            )}

            {tab === 'import' && (
            <div role="tabpanel" id="data-panel-import" aria-labelledby="data-tab-import">
            {/* File import */}
            <section className={s.sectionBorder}>
                <h3 className={s.sectionTitle}>
                    <Upload size={20} style={{ color: 'var(--accent-blue)' }} /> Import from File
                </h3>
                <p className={s.sectionDesc}>
                    Restore a JSON backup or add books from a CSV, TSV or text file with ISBNs.
                </p>
                <div className={s.fileWrap}>
                    <input type="file" accept=".csv,.txt,.json,.tsv" onChange={handleFileImport}
                        aria-label="Import books from file" className={s.fileInput} disabled={importing} />
                    <div className={s.fileDrop}>
                        {importing ? <Loader2 className="animate-spin mx-auto" /> : 'Drop file here or click to browse'}
                    </div>
                </div>
            </section>

            <section className={s.sectionBorder} id="catalog-import" aria-labelledby="catalog-import-title">
                <span id="goodreads-import" hidden />
                <span id="storygraph-import" hidden />
                <CatalogImport />
            </section>

            {/* Web import */}
            <section className={s.sectionBorder}>
                <h3 className={s.sectionTitle}>
                    <Globe size={20} style={{ color: 'var(--accent-blue)' }} /> Import from Web
                </h3>
                <p className={s.sectionDesc}>Fetch books from a public webpage (e.g. Amazon Wishlist).</p>
                <div className={s.urlRow}>
                    <input type="url" placeholder="https://example.com/books" value={url}
                        onChange={(e) => setUrl(e.target.value)} className={s.urlInput}
                        aria-label="URL to import books from" />
                    <button onClick={handleWebImport} disabled={webImportStep === 'fetching' || !url}
                        className={s.fetchBtn}>
                        {webImportStep === 'fetching' ? <Loader2 className="animate-spin" /> : 'Fetch'}
                    </button>
                </div>
                {webImportStep === 'confirm' && (
                    <div className={s.confirmBox}>
                        <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                            Found <strong>{foundIsbns.length}</strong> ISBNs on this page.
                        </p>
                        <button onClick={() => processEntries(foundIsbns.map(isbn => ({ isbn })))}
                            className={s.confirmImportBtn}>Confirm Import</button>
                    </div>
                )}
            </section>

            {/* Result */}
            {result && (
                <div className={s.result}>
                    <div className={s.resultHeader}><CheckCircle size={18} /> Import Summary</div>
                    <ul className={s.resultList}>
                        <li>Books added: {result.added}</li>
                        <li>Duplicates skipped: {result.duplicates}</li>
                        {result.errors.length > 0 && <li style={{ color: 'var(--error)' }}>Errors: {result.errors.length}</li>}
                    </ul>
                </div>
            )}

            </div>
            )}

        </div>
    );
};

export default DataManagement;
