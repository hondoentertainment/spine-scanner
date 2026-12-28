import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowUpDown,
  Barcode,
  ChevronDown,
  Ellipsis,
  BookOpen,
  BookmarkPlus,
  CheckCircle,
  CheckSquare,
  Clock,
  Filter,
  Inbox,
  LayoutGrid,
  Library,
  LibraryBig,
  List,
  Columns2,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  Layers,
  MapPin,
  Settings,
  Trash2,
  WandSparkles,
  X,
  XCircle,
} from 'lucide-react';
import { requestLibraryCloudRefresh } from '../hooks/libraryCloudRefresh.ts';
import { runLibraryPullRefresh } from '../hooks/pullToRefresh.ts';
import { usePullToRefresh } from '../hooks/usePullToRefresh.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import type { BookEntry, SavedView, SmartShelf } from '../types.ts';
import { SHELF_COLORS } from '../types.ts';
import BookCard from './BookCard.tsx';
import StarRating from './StarRating.tsx';
import BookDetail from './BookDetail.tsx';
import ShelfManager from './ShelfManager.tsx';
import { useToast } from './Toast.tsx';
import { isMvpMode } from '../lib/appMode.ts';
import { getReadingProgressPercent } from '../utils/bookState.ts';
import { pluralize } from '../utils/plural.ts';
import { getLibraryInsights } from '../utils/bookPresentation.ts';
import BookCover from './BookCover.tsx';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { filterLibraryBooks, matchesLibrarySearch } from '../utils/libraryFilter.ts';
import { clearRecentLibrarySearches, loadRecentLibrarySearches, rememberLibrarySearch } from '../utils/recentLibrarySearch.ts';
import { isLoanOverdue, isOnLoan } from '../utils/loans.ts';
import { choiceStillValid, formatPhysicalLocation, hasPhysicalLocation, locationFilterChoices, matchesPhysicalLocation, normalizePhysicalLocation } from '../utils/physicalLocation.ts';
import { LOCATE_HIGHLIGHT_MS, LOCATE_ON_SHELF_PARAM } from '../utils/locateOnShelf.ts';
import LocateOnShelfButton from './LocateOnShelfButton.tsx';
import PhysicalShelfMap from './PhysicalShelfMap.tsx';
import LibraryExportButtons from './LibraryExportButtons.tsx';
import { HighlightedText, SearchMatchLines } from './SearchHighlight.tsx';
import ReadNextFromShelf from './ReadNextFromShelf.tsx';
import VisualBookshelf from './VisualBookshelf.tsx';
import s from './LibraryList.module.css';

type SortField = 'title' | 'author' | 'dateAdded' | 'pageCount' | 'rating';
type StatusFilter = BookEntry['status'] | 'all';
type ViewMode = 'grid' | 'list' | 'masonry' | 'bookshelf';
type LibrarySegment = 'foryou' | 'shelves' | 'all';

interface LibraryListProps {
  onStartScanning?: () => void;
  initialOpenIsbn?: string | null;
  initialOpenId?: string | null;
  onOpenComplete?: () => void;
  initialSeriesFilter?: string | null;
}

const UNASSIGNED_LOCATION_OPTION = '__unassigned__';

function locationSelectValue(filter: string | null): string {
  if (filter === null) return '';
  if (filter === '') return UNASSIGNED_LOCATION_OPTION;
  return filter;
}

function locationFilterFromSelect(value: string): string | null {
  if (value === '') return null;
  if (value === UNASSIGNED_LOCATION_OPTION) return '';
  return value;
}

function createId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

function bookMatchesSmartShelf(book: BookEntry, smartShelf: SmartShelf): boolean {
  const searchTerm = smartShelf.searchTerm?.trim().toLowerCase() ?? '';
  const matchesSearch = matchesLibrarySearch(book, searchTerm);
  const matchesStatus = !smartShelf.statusFilter || smartShelf.statusFilter === 'all' || book.status === smartShelf.statusFilter;
  const matchesReview = !smartShelf.reviewOnly || book.needsReview === true;
  const matchesMin = smartShelf.minPageCount == null || (book.pageCount || 0) >= smartShelf.minPageCount;
  const matchesMax = smartShelf.maxPageCount == null || (book.pageCount || 0) <= smartShelf.maxPageCount;
  const matchesLocation = matchesPhysicalLocation(book, smartShelf);
  return matchesSearch && matchesStatus && matchesReview && matchesMin && matchesMax && matchesLocation;
}

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string; icon: React.ReactNode }> = [
  { value: 'all', label: 'All', icon: <LibraryBig size={14} /> },
  { value: 'to-read', label: 'Want to read', icon: <Clock size={14} /> },
  { value: 'reading', label: 'Reading', icon: <BookOpen size={14} /> },
  { value: 'read', label: 'Read', icon: <CheckCircle size={14} /> },
  { value: 'dnf', label: 'DNF', icon: <XCircle size={14} /> },
];

const SORT_OPTIONS: Array<{ value: SortField; label: string }> = [
  { value: 'dateAdded', label: 'Recently added' },
  { value: 'title', label: 'Title' },
  { value: 'author', label: 'Author' },
  { value: 'pageCount', label: 'Page count' },
  { value: 'rating', label: 'Rating' },
];

export default function LibraryList({ onStartScanning, initialOpenIsbn, initialOpenId, onOpenComplete, initialSeriesFilter }: LibraryListProps) {
  const mvp = isMvpMode();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    books,
    shelves,
    updateBookStatus,
    bulkUpdateStatus,
    bulkAssignShelf,
    bulkAssignLocation,
    bulkRemoveBooks,
    bulkUpdateBooks,
  } = useBookStore();
  const { preferences, updatePreferences } = useProfileStore();
  const { toast, confirm } = useToast();
  const refreshFromPull = useCallback(async () => {
    const feedback = await runLibraryPullRefresh({
      signedIn: Boolean(useAuthStore.getState().user),
      syncCloud: requestLibraryCloudRefresh,
      reloadLocal: async () => {
        await useBookStore.persist.rehydrate();
      },
    });
    toast(feedback.message, feedback.tone);
    return feedback;
  }, [toast]);
  const pull = usePullToRefresh({ onRefresh: refreshFromPull });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pointerDownRef = useRef(false);
  const pendingRecentTerm = useRef<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentLibrarySearches());
  const [shelfFilter, setShelfFilter] = useState<string | null>(null);
  const [locationRoom, setLocationRoom] = useState<string | null>(null);
  const [locationCase, setLocationCase] = useState<string | null>(null);
  const [locationShelf, setLocationShelf] = useState<string | null>(null);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [seriesFilter, setSeriesFilter] = useState<string | null>(initialSeriesFilter ?? null);
  const [lentOnly, setLentOnly] = useState(false);
  const [minPages, setMinPages] = useState('');
  const [maxPages, setMaxPages] = useState('');
  const [minRating, setMinRating] = useState<number | null>(null);
  const [selectedBook, setSelectedBook] = useState<BookEntry | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [bulkShelfId, setBulkShelfId] = useState('');
  const [bulkLocationRoom, setBulkLocationRoom] = useState('');
  const [bulkLocationCase, setBulkLocationCase] = useState('');
  const [bulkLocationShelf, setBulkLocationShelf] = useState('');
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(null);
  const [activeSmartShelfId, setActiveSmartShelfId] = useState<string | null>(null);
  const [showSaveViewForm, setShowSaveViewForm] = useState(false);
  const [showSmartShelfForm, setShowSmartShelfForm] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [newSmartShelfName, setNewSmartShelfName] = useState('');
  const [librarySegment, setLibrarySegment] = useState<LibrarySegment>(() => (
    isMvpMode() || initialSeriesFilter ? 'all' : 'foryou'
  ));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [highlightBookId, setHighlightBookId] = useState<string | null>(null);
  const [locateShelfView, setLocateShelfView] = useState(false);
  const locateShelfRef = useRef<HTMLDivElement>(null);

  const sortBy = preferences.librarySortBy;
  const sortAsc = preferences.librarySortAsc;
  const statusFilter = preferences.libraryStatusFilter;
  const viewMode = preferences.libraryViewMode;
  const smartShelves = preferences.smartShelves;
  const savedViews = preferences.savedViews;

  const setSortBy = useCallback((value: SortField) => updatePreferences({ librarySortBy: value }), [updatePreferences]);
  const setSortAsc = useCallback((value: boolean) => updatePreferences({ librarySortAsc: value }), [updatePreferences]);
  const setStatusFilter = useCallback((value: StatusFilter) => updatePreferences({ libraryStatusFilter: value }), [updatePreferences]);
  const setViewMode = useCallback((value: ViewMode) => updatePreferences({ libraryViewMode: value }), [updatePreferences]);

  const advancedFilterCount = useMemo(() => {
    let count = 0;
    if (seriesFilter) count += 1;
    if (locationRoom != null) count += 1;
    if (locationCase != null) count += 1;
    if (locationShelf != null) count += 1;
    if (shelfFilter) count += 1;
    if (minPages.trim()) count += 1;
    if (maxPages.trim()) count += 1;
    if (minRating != null) count += 1;
    if (sortBy !== 'dateAdded' || sortAsc) count += 1;
    return count;
  }, [seriesFilter, locationRoom, locationCase, locationShelf, shelfFilter, minPages, maxPages, minRating, sortBy, sortAsc]);

  useEffect(() => {
    try {
      sessionStorage.setItem('spine-library-session', '1');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const review = searchParams.get('review') === '1';
    const lent = searchParams.get('lent') === '1';
    const wishlist = searchParams.get('wishlist') === '1';
    const series = searchParams.get('series');
    if (!review && !lent && !wishlist && !series) return;
    if (review) setReviewOnly(true);
    if (lent) setLentOnly(true);
    if (series) setSeriesFilter(series);
    if (wishlist) setStatusFilter('to-read');
    setLibrarySegment('all');
    const next = new URLSearchParams(searchParams);
    next.delete('review');
    next.delete('lent');
    next.delete('wishlist');
    next.delete('series');
    setSearchParams(next, { replace: true });
    requestAnimationFrame(() => {
      explorerRef.current?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
    });
  }, [searchParams, setSearchParams, setStatusFilter]);

  const resetActivePresets = useCallback(() => {
    setActiveSavedViewId(null);
    setActiveSmartShelfId(null);
  }, []);

  const clearFilters = useCallback(() => {
    setSearchTerm('');
    setShelfFilter(null);
    setReviewOnly(false);
    setSeriesFilter(null);
    setLentOnly(false);
    setMinPages('');
    setMaxPages('');
    setMinRating(null);
    setLocationRoom(null);
    setLocationCase(null);
    setLocationShelf(null);
    setStatusFilter('all');
    setLocateShelfView(false);
    setHighlightBookId(null);
    resetActivePresets();
  }, [resetActivePresets, setStatusFilter]);

  const publishRecentSearch = useCallback((term: string) => {
    pendingRecentTerm.current = null;
    setRecentSearches(rememberLibrarySearch(term));
  }, []);

  // A press that leaves the search box blurs it before click. Publishing the
  // Recent row in that blur moves Scan it and Add to want to read out from
  // under the pointer. Hold the row until the press ends, then paint it after
  // the click.
  useEffect(() => {
    const onPointerDown = () => {
      pointerDownRef.current = true;
    };
    const onPointerUp = () => {
      pointerDownRef.current = false;
      const term = pendingRecentTerm.current;
      if (!term) return;
      window.setTimeout(() => {
        if (pendingRecentTerm.current !== term) return;
        publishRecentSearch(term);
      }, 0);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      const term = pendingRecentTerm.current;
      if (!term) return;
      pendingRecentTerm.current = null;
      rememberLibrarySearch(term);
    };
  }, [publishRecentSearch]);

  const rememberSearch = useCallback((term: string) => {
    const trimmed = term.trim();
    if (trimmed.length < 2) return;
    if (pointerDownRef.current) {
      pendingRecentTerm.current = trimmed;
      return;
    }
    publishRecentSearch(trimmed);
  }, [publishRecentSearch]);

  const scanMissingBook = useCallback(() => {
    if (onStartScanning) {
      onStartScanning();
      return;
    }
    navigate('/scan');
  }, [navigate, onStartScanning]);

  const addSearchToWant = useCallback(() => {
    const title = searchTerm.trim();
    if (!title) {
      searchInputRef.current?.focus();
      toast('Type a title in the search box first.', 'info');
      return;
    }
    const lowered = title.toLowerCase();
    const compact = title.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
    const isbn = isValidIsbn(compact) ? normalizeToIsbn13(compact) : '';
    const owned = books.some((book) => (
      book.title.trim().toLowerCase() === lowered
      || (isbn !== '' && book.isbn === isbn)
    ));
    if (owned) {
      toast(`${title} is already in your library.`, 'info');
      return;
    }
    const alreadyWanted = useWantStore.getState().items.some((item) => (
      item.title.trim().toLowerCase() === lowered
      || (isbn !== '' && item.isbn === isbn)
    ));
    if (alreadyWanted) {
      toast(`${title} is already on your want-to-read list.`, 'info');
      return;
    }
    const library = books.map((book) => ({ title: book.title, author: book.author, isbn: book.isbn }));
    const status = useWantStore.getState().addWanted({
      title,
      author: 'Unknown',
      ...(isbn ? { isbn } : {}),
      source: 'search',
    }, library);
    if (status !== 'added') {
      if (status === 'owned') toast(`${title} is already in your library.`, 'info');
      else if (status === 'wanted') toast(`${title} is already on your want-to-read list.`, 'info');
      else toast('Type a title in the search box first.', 'warning');
      return;
    }
    const added = useWantStore.getState().items.find((item) => item.title === title);
    toast(`Added ${title} to your want-to-read list`, 'success', 6000, undefined, {
      label: 'Undo',
      onClick: () => {
        if (added) useWantStore.getState().removeWanted(added.id);
      },
    });
  }, [books, searchTerm, toast]);

  const seriesNames = useMemo(() => {
    const set = new Set<string>();
    for (const book of books) {
      const name = book.seriesName?.trim();
      if (name) set.add(name);
    }
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [books]);

  const insights = useMemo(() => getLibraryInsights(books), [books]);
  const reviewBooks = useMemo(
    () => books.filter((book) => book.needsReview).sort((a, b) => Date.parse(b.dateAdded) - Date.parse(a.dateAdded)),
    [books]
  );

  const filteredAndSorted = useMemo(() => {
    const forYou = librarySegment === 'foryou';
    const effectiveSortBy = forYou ? 'dateAdded' : sortBy;
    const effectiveSortAsc = forYou ? false : sortAsc;
    const minPageValue = minPages.trim() ? parseInt(minPages, 10) : null;
    const maxPageValue = maxPages.trim() ? parseInt(maxPages, 10) : null;

    return filterLibraryBooks(books, {
      searchTerm,
      status: statusFilter,
      shelfId: shelfFilter,
      reviewOnly,
      seriesName: seriesFilter,
      lentOnly,
      minPages: minPageValue,
      maxPages: maxPageValue,
      minRating,
      locationRoom,
      locationCase,
      locationShelf,
    })
      .sort((a, b) => {
        let cmp = 0;
        switch (effectiveSortBy) {
          case 'title':
            cmp = a.title.localeCompare(b.title);
            break;
          case 'author':
            cmp = a.author.localeCompare(b.author);
            break;
          case 'dateAdded':
            cmp = a.dateAdded.localeCompare(b.dateAdded);
            break;
          case 'pageCount':
            cmp = (a.pageCount || 0) - (b.pageCount || 0);
            break;
          case 'rating':
            cmp = (a.rating ?? 0) - (b.rating ?? 0);
            break;
        }
        return effectiveSortAsc ? cmp : -cmp;
      });
  }, [books, searchTerm, statusFilter, shelfFilter, reviewOnly, seriesFilter, lentOnly, minPages, maxPages, minRating, locationRoom, locationCase, locationShelf, sortBy, sortAsc, librarySegment]);

  const locateShelfBooks = useMemo(() => {
    if (!locateShelfView) return filteredAndSorted;
    return books.filter((book) => matchesPhysicalLocation(book, {
      locationRoom,
      locationCase,
      locationShelf,
    }));
  }, [books, filteredAndSorted, locateShelfView, locationRoom, locationCase, locationShelf]);

  const selectedShelf = shelves.find((shelf) => shelf.id === shelfFilter) ?? null;
  const filterChips = useMemo(() => {
    const chips: { id: string; label: string; onRemove: () => void }[] = [];
    const trimmedSearch = searchTerm.trim();
    if (trimmedSearch) {
      chips.push({ id: 'search', label: `Search: ${trimmedSearch}`, onRemove: () => setSearchTerm('') });
    }
    if (statusFilter !== 'all') {
      chips.push({
        id: 'status',
        label: `Status: ${statusFilter === 'to-read' ? 'Want to read' : statusFilter === 'dnf' ? 'DNF' : statusFilter}`,
        onRemove: () => setStatusFilter('all'),
      });
    }
    if (selectedShelf) {
      chips.push({
        id: 'shelf',
        label: `Shelf: ${selectedShelf.name}`,
        onRemove: () => setShelfFilter(null),
      });
    }
    if (reviewOnly) {
      chips.push({ id: 'review', label: 'Needs review', onRemove: () => setReviewOnly(false) });
    }
    if (seriesFilter) {
      chips.push({
        id: 'series',
        label: `Series: ${seriesFilter}`,
        onRemove: () => setSeriesFilter(null),
      });
    }
    if (lentOnly) {
      chips.push({ id: 'lent', label: 'Lent out', onRemove: () => setLentOnly(false) });
    }
    if (locationRoom != null) {
      chips.push({
        id: 'locationRoom',
        label: `Room: ${locationRoom || 'No room'}`,
        onRemove: () => setLocationRoom(null),
      });
    }
    if (locationCase != null) {
      chips.push({
        id: 'locationCase',
        label: `Case: ${locationCase || 'No case'}`,
        onRemove: () => setLocationCase(null),
      });
    }
    if (locationShelf != null) {
      chips.push({
        id: 'locationShelf',
        label: `Shelf: ${locationShelf || 'No shelf label'}`,
        onRemove: () => setLocationShelf(null),
      });
    }
    if (minPages.trim()) {
      chips.push({
        id: 'minPages',
        label: `Min pages: ${minPages.trim()}`,
        onRemove: () => setMinPages(''),
      });
    }
    if (maxPages.trim()) {
      chips.push({
        id: 'maxPages',
        label: `Max pages: ${maxPages.trim()}`,
        onRemove: () => setMaxPages(''),
      });
    }
    if (minRating != null) {
      chips.push({
        id: 'minRating',
        label: `Rated ${minRating}+`,
        onRemove: () => setMinRating(null),
      });
    }
    return chips;
  }, [searchTerm, statusFilter, selectedShelf, reviewOnly, seriesFilter, lentOnly, locationRoom, locationCase, locationShelf, minPages, maxPages, minRating, setStatusFilter]);

  const libraryRef = useRef<HTMLElement>(null);
  const listParentRef = useRef<HTMLDivElement>(null);
  const gridParentRef = useRef<HTMLDivElement>(null);
  const explorerRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismissTools = (event: Event) => {
      const menu = toolsRef.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', dismissTools);
    document.addEventListener('focusin', dismissTools);
    return () => {
      document.removeEventListener('pointerdown', dismissTools);
      document.removeEventListener('focusin', dismissTools);
    };
  }, []);
  const [gridColumns, setGridColumns] = useState(3);
  const gridColumnWidth = 258;
  const hasResults = filteredAndSorted.length > 0;
  const effectiveGridColumns = viewMode === 'masonry' ? 2 : gridColumns;

  useEffect(() => {
    const container = gridParentRef.current;
    if (!container || (viewMode !== 'grid' && viewMode !== 'masonry') || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    if (viewMode === 'masonry') return undefined;

    const observer = new ResizeObserver(([entry]) => {
      const cols = Math.max(1, Math.floor(entry.contentRect.width / gridColumnWidth));
      setGridColumns(cols);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [viewMode, librarySegment, hasResults]);

  const [listScrollMargin, setListScrollMargin] = useState(0);
  const [gridScrollMargin, setGridScrollMargin] = useState(0);
  const gridRowCount = Math.ceil(filteredAndSorted.length / effectiveGridColumns);

  useEffect(() => {
    const measure = () => {
      const topOf = (node: HTMLDivElement | null) => node ? node.getBoundingClientRect().top + window.scrollY : 0;
      setListScrollMargin(topOf(listParentRef.current));
      setGridScrollMargin(topOf(gridParentRef.current));
    };
    measure();
    // Opening library tools, adding a filter or changing the recent shelf
    // moves the first virtual row even if the number of results is unchanged.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (libraryRef.current) observer?.observe(libraryRef.current);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [viewMode, librarySegment, filteredAndSorted.length]);

  // Window scroll keeps the grid in the page instead of a nested scroller.
  const virtualizer = useWindowVirtualizer({
    count: viewMode === 'list' ? filteredAndSorted.length : 0,
    estimateSize: () => 110,
    overscan: 8,
    scrollMargin: listScrollMargin,
    measureElement: (element) => element.getBoundingClientRect().height,
  });

  const gridVirtualizer = useWindowVirtualizer({
    count: viewMode === 'grid' || viewMode === 'masonry' ? gridRowCount : 0,
    estimateSize: () => (viewMode === 'masonry' ? 520 : 460),
    overscan: 4,
    scrollMargin: gridScrollMargin,
    measureElement: (element) => element.getBoundingClientRect().height,
  });

  useEffect(() => {
    if (initialOpenId) {
      const book = books.find((entry) => entry.id === initialOpenId);
      if (book) {
        setSelectedBook(book);
      } else {
        toast('That book is not in your library', 'info');
      }
      onOpenComplete?.();
      return;
    }
    if (!initialOpenIsbn) return;
    const book = books.find((entry) => entry.isbn === initialOpenIsbn);
    if (book) {
      setSelectedBook(book);
    } else {
      toast(`No book with ISBN ${initialOpenIsbn} in your library`, 'info');
    }
    onOpenComplete?.();
  }, [initialOpenId, initialOpenIsbn, books, onOpenComplete, toast]);

  useEffect(() => {
    if (initialSeriesFilter) setSeriesFilter(initialSeriesFilter);
  }, [initialSeriesFilter]);

  useEffect(() => {
    const locateId = searchParams.get(LOCATE_ON_SHELF_PARAM);
    if (!locateId) return;
    const book = books.find((entry) => entry.id === locateId);
    const next = new URLSearchParams(searchParams);
    next.delete(LOCATE_ON_SHELF_PARAM);
    setSearchParams(next, { replace: true });
    if (!book) {
      toast('That book is not in your library', 'info');
      return;
    }
    if (!hasPhysicalLocation(book)) {
      toast('That book has no shelf location yet.', 'info');
      return;
    }
    const location = normalizePhysicalLocation(book);
    setSelectedBook(null);
    setSearchTerm('');
    setShelfFilter(null);
    setReviewOnly(false);
    setSeriesFilter(null);
    setLentOnly(false);
    setLocationRoom(location.locationRoom);
    setLocationCase(location.locationCase);
    setLocationShelf(location.locationShelf);
    setLibrarySegment(mvp ? 'all' : 'shelves');
    setHighlightBookId(book.id);
    setLocateShelfView(true);
    resetActivePresets();
    window.setTimeout(() => {
      const spine = document.querySelector<HTMLElement>(`[data-book-id="${CSS.escape(book.id)}"]`);
      (spine ?? locateShelfRef.current)?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    }, 50);
  }, [books, mvp, resetActivePresets, searchParams, setSearchParams, toast]);

  useEffect(() => {
    if (!highlightBookId) return undefined;
    const timer = window.setTimeout(() => setHighlightBookId(null), LOCATE_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightBookId]);

  useEffect(() => {
    if (!selectionMode) {
      setSelectedIds([]);
    }
  }, [selectionMode]);

  useEffect(() => {
    setSelectedIds((current) => current.filter((id) => books.some((book) => book.id === id)));
  }, [books]);

  const freshSelectedBook = selectedBook
    ? books.find((entry) => entry.id === selectedBook.id) ?? null
    : null;

  const emptyLibrary = books.length === 0;
  const emptyFilteredResults = !emptyLibrary && filteredAndSorted.length === 0;

  const toggleBookSelection = useCallback((bookId: string) => {
    setSelectedIds((current) => (
      current.includes(bookId)
        ? current.filter((id) => id !== bookId)
        : [...current, bookId]
    ));
  }, []);

  const toggleVisibleSelection = useCallback(() => {
    const visibleIds = filteredAndSorted.map((book) => book.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    setSelectedIds((current) => (
      allVisibleSelected
        ? current.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...current, ...visibleIds]))
    ));
  }, [filteredAndSorted, selectedIds]);

  const handleBookOpen = useCallback((book: BookEntry) => {
    if (selectionMode) {
      toggleBookSelection(book.id);
      return;
    }
    setSelectedBook(book);
  }, [selectionMode, toggleBookSelection]);

  /** Stable ref for virtualized grid cards — avoids new `onClick` per row (memo-friendly). */
  const openBookById = useCallback((id: string) => {
    const book = useBookStore.getState().books.find((b) => b.id === id);
    if (!book) return;
    handleBookOpen(book);
  }, [handleBookOpen]);

  const applySavedView = useCallback((view: SavedView) => {
    setSearchTerm(view.searchTerm);
    setShelfFilter(view.shelfId ?? null);
    setStatusFilter(view.statusFilter);
    setSortBy(view.sortBy);
    setSortAsc(view.sortAsc);
    setReviewOnly(view.reviewOnly ?? false);
    setMinPages(view.minPageCount == null ? '' : String(view.minPageCount));
    setMaxPages(view.maxPageCount == null ? '' : String(view.maxPageCount));
    setLocationRoom(view.locationRoom ?? null);
    setLocationCase(view.locationCase ?? null);
    setLocationShelf(view.locationShelf ?? null);
    setActiveSavedViewId(view.id);
    setActiveSmartShelfId(view.smartShelfId ?? null);
  }, [setSortAsc, setSortBy, setStatusFilter]);

  const applySmartShelf = useCallback((smartShelf: SmartShelf) => {
    setSearchTerm(smartShelf.searchTerm ?? '');
    setStatusFilter(smartShelf.statusFilter ?? 'all');
    setReviewOnly(Boolean(smartShelf.reviewOnly));
    setMinPages(smartShelf.minPageCount == null ? '' : String(smartShelf.minPageCount));
    setMaxPages(smartShelf.maxPageCount == null ? '' : String(smartShelf.maxPageCount));
    setLocationRoom(smartShelf.locationRoom ?? null);
    setLocationCase(smartShelf.locationCase ?? null);
    setLocationShelf(smartShelf.locationShelf ?? null);
    setShelfFilter(null);
    setActiveSmartShelfId(smartShelf.id);
    setActiveSavedViewId(null);
  }, [setStatusFilter]);

  const saveCurrentView = useCallback(() => {
    const trimmedName = newViewName.trim();
    if (!trimmedName) {
      toast('Name this saved view before saving.', 'warning');
      return;
    }

    const nextView: SavedView = {
      id: createId(),
      name: trimmedName,
      searchTerm,
      statusFilter,
      shelfId: shelfFilter,
      sortBy,
      sortAsc,
      smartShelfId: activeSmartShelfId,
      reviewOnly,
      minPageCount: minPages.trim() ? parseInt(minPages, 10) : null,
      maxPageCount: maxPages.trim() ? parseInt(maxPages, 10) : null,
      locationRoom,
      locationCase,
      locationShelf,
    };

    updatePreferences({ savedViews: [...savedViews, nextView] });
    setActiveSavedViewId(nextView.id);
    setShowSaveViewForm(false);
    setNewViewName('');
    toast(`Saved "${trimmedName}"`, 'success');
  }, [
    activeSmartShelfId,
    maxPages,
    minPages,
    newViewName,
    reviewOnly,
    savedViews,
    searchTerm,
    shelfFilter,
    locationRoom,
    locationCase,
    locationShelf,
    sortAsc,
    sortBy,
    statusFilter,
    toast,
    updatePreferences,
  ]);

  const saveCurrentSmartShelf = useCallback(() => {
    const trimmedName = newSmartShelfName.trim();
    if (!trimmedName) {
      toast('Name this smart shelf before saving.', 'warning');
      return;
    }

    const nextShelf: SmartShelf = {
      id: createId(),
      name: trimmedName,
      color: SHELF_COLORS[smartShelves.length % SHELF_COLORS.length],
      searchTerm,
      statusFilter,
      reviewOnly,
      minPageCount: minPages.trim() ? parseInt(minPages, 10) : null,
      maxPageCount: maxPages.trim() ? parseInt(maxPages, 10) : null,
      locationRoom,
      locationCase,
      locationShelf,
    };

    updatePreferences({ smartShelves: [...smartShelves, nextShelf] });
    setActiveSmartShelfId(nextShelf.id);
    setActiveSavedViewId(null);
    setShowSmartShelfForm(false);
    setNewSmartShelfName('');
    toast(`Smart shelf "${trimmedName}" created`, 'success');
  }, [
    maxPages,
    minPages,
    newSmartShelfName,
    reviewOnly,
    locationRoom,
    locationCase,
    locationShelf,
    searchTerm,
    smartShelves,
    statusFilter,
    toast,
    updatePreferences,
  ]);

  const removeSavedView = useCallback((viewId: string) => {
    updatePreferences({ savedViews: savedViews.filter((view) => view.id !== viewId) });
    if (activeSavedViewId === viewId) {
      setActiveSavedViewId(null);
    }
  }, [activeSavedViewId, savedViews, updatePreferences]);

  const removeSmartShelf = useCallback((smartShelfId: string) => {
    updatePreferences({
      smartShelves: smartShelves.filter((smartShelf) => smartShelf.id !== smartShelfId),
      savedViews: savedViews.map((view) => (
        view.smartShelfId === smartShelfId
          ? { ...view, smartShelfId: null }
          : view
      )),
    });
    if (activeSmartShelfId === smartShelfId) {
      setActiveSmartShelfId(null);
    }
  }, [activeSmartShelfId, savedViews, smartShelves, updatePreferences]);

  const handleBulkDelete = useCallback(async () => {
    if (selectedIds.length === 0) return;
    const yes = await confirm({
      title: 'Delete selected books',
      message: `Remove ${selectedIds.length} selected book${selectedIds.length > 1 ? 's' : ''} from your library?`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!yes) return;

    bulkRemoveBooks(selectedIds);
    setSelectedIds([]);
    setSelectionMode(false);
    toast('Selected books removed', 'info');
  }, [bulkRemoveBooks, confirm, selectedIds, toast]);

  const handleBulkStatus = useCallback((nextStatus: BookEntry['status']) => {
    if (selectedIds.length === 0) return;
    bulkUpdateStatus(selectedIds, nextStatus);
    toast(`Updated ${selectedIds.length} book${selectedIds.length > 1 ? 's' : ''}`, 'success');
  }, [bulkUpdateStatus, selectedIds, toast]);

  const handleBulkResolveReview = useCallback(() => {
    if (selectedIds.length === 0) return;
    bulkUpdateBooks(selectedIds, { needsReview: false, reviewReason: '' });
    toast('Resolved review flags for selected books', 'success');
  }, [bulkUpdateBooks, selectedIds, toast]);

  const handleBulkAssignShelf = useCallback(() => {
    if (!bulkShelfId || selectedIds.length === 0) return;
    bulkAssignShelf(selectedIds, bulkShelfId);
    const shelf = shelves.find((entry) => entry.id === bulkShelfId);
    toast(`Added selected books to ${shelf?.name ?? 'shelf'}`, 'success');
    setBulkShelfId('');
  }, [bulkAssignShelf, bulkShelfId, selectedIds, shelves, toast]);

  const handleBulkAssignLocation = useCallback(() => {
    if (selectedIds.length === 0) return;
    const nextRoom = bulkLocationRoom.trim();
    const nextCase = bulkLocationCase.trim();
    const nextShelf = bulkLocationShelf.trim();
    if (!nextRoom && !nextCase && !nextShelf) {
      toast('Enter a room, case, or shelf to assign.', 'warning');
      return;
    }
    bulkAssignLocation(selectedIds, {
      ...(nextRoom ? { locationRoom: nextRoom } : {}),
      ...(nextCase ? { locationCase: nextCase } : {}),
      ...(nextShelf ? { locationShelf: nextShelf } : {}),
    });
    const where = [nextRoom, nextCase, nextShelf && formatPhysicalLocation({ locationShelf: nextShelf })]
      .filter(Boolean)
      .join(' · ');
    toast(`Set ${where} on ${selectedIds.length} book${selectedIds.length > 1 ? 's' : ''}`, 'success');
    setBulkLocationRoom('');
    setBulkLocationCase('');
    setBulkLocationShelf('');
  }, [bulkAssignLocation, bulkLocationCase, bulkLocationRoom, bulkLocationShelf, selectedIds, toast]);

  const roomChoices = useMemo(
    () => locationFilterChoices(books, 'locationRoom'),
    [books],
  );
  const caseChoices = useMemo(
    () => locationFilterChoices(books, 'locationCase', { locationRoom }),
    [books, locationRoom],
  );
  const shelfChoices = useMemo(
    () => locationFilterChoices(books, 'locationShelf', { locationRoom, locationCase }),
    [books, locationRoom, locationCase],
  );
  const showLocationFilters = books.some(hasPhysicalLocation)
    || locationRoom != null
    || locationCase != null
    || locationShelf != null;

  const applyLocationFromSelect = useCallback((
    field: 'room' | 'case' | 'shelf',
    value: string,
  ) => {
    const nextRoom = field === 'room' ? locationFilterFromSelect(value) : locationRoom;
    let nextCase = field === 'case' ? locationFilterFromSelect(value) : locationCase;
    let nextShelf = field === 'shelf' ? locationFilterFromSelect(value) : locationShelf;
    if (field === 'room') {
      const cases = locationFilterChoices(books, 'locationCase', { locationRoom: nextRoom });
      if (!choiceStillValid(cases, nextCase)) nextCase = null;
      const shelvesForCase = locationFilterChoices(books, 'locationShelf', { locationRoom: nextRoom, locationCase: nextCase });
      if (!choiceStillValid(shelvesForCase, nextShelf)) nextShelf = null;
    } else if (field === 'case') {
      const shelvesForCase = locationFilterChoices(books, 'locationShelf', { locationRoom: nextRoom, locationCase: nextCase });
      if (!choiceStillValid(shelvesForCase, nextShelf)) nextShelf = null;
    }
    setLocationRoom(nextRoom);
    setLocationCase(nextCase);
    setLocationShelf(nextShelf);
    resetActivePresets();
  }, [books, locationCase, locationRoom, locationShelf, resetActivePresets]);

  const pullSettled = pull.phase === 'refreshing' || pull.phase === 'success' || pull.phase === 'error' || pull.phase === 'info';
  const pullAnnounces = pull.phase === 'pulling' || pull.phase === 'ready' || pull.phase === 'refreshing';

  return (
    <section ref={libraryRef} className={s.container} aria-busy={pull.phase === 'refreshing'}>
      {pull.enabled && pull.phase !== 'idle' && (
        <div
          className={`${s.pullIndicator} ${pull.reducedMotion ? s.pullIndicatorReduced : s.pullIndicatorTravel} ${pullSettled ? s.pullSettled : ''} ${pull.phase === 'success' ? s.pullSuccess : ''} ${pull.phase === 'error' ? s.pullError : ''}`}
          style={pull.reducedMotion ? undefined : { transform: `translate3d(-50%, ${pull.offset}px, 0)` }}
          role={pullAnnounces ? 'status' : undefined}
          aria-live={pullAnnounces ? 'polite' : undefined}
          aria-hidden={pullAnnounces ? undefined : true}
          data-reduced-motion={pull.reducedMotion ? 'true' : 'false'}
        >
          <RefreshCw
            size={16}
            aria-hidden
            className={pull.phase === 'refreshing' && !pull.reducedMotion ? s.pullSpinner : undefined}
          />
          {pull.label}
        </div>
      )}
      <div className={s.compactHeading}>
        <h1 className={s.title}>Library</h1>
        {!emptyLibrary && (
          <div className={s.scanActions}>
            <button type="button" className={s.primaryAction} onClick={() => navigate('/scan?mode=shelf', { state: { returnOnShelfExit: true } })}>
              <ScanLine size={19} aria-hidden /> Live shelf
            </button>
            <button type="button" className={s.singleScan} onClick={scanMissingBook} aria-label="Scan one book" title="Scan another book">
              <Barcode size={20} aria-hidden /><span>One book</span>
            </button>
          </div>
        )}
        {mvp && (
          <button type="button" className={s.singleScan} onClick={() => navigate('/friends')} aria-label="Friends, shared shelves you follow">
            Friends
          </button>
        )}
        {!mvp && (
          <details className={s.moreTools} ref={toolsRef} onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
            <summary aria-label="Library tools" title="Library tools"><Ellipsis size={21} aria-hidden /></summary>
            <nav className={s.libraryTools} aria-label="Library sections">
              <button type="button" onClick={() => navigate('/recommendations')} aria-label="Recommended for your shelves">
                Recommended
              </button>
              <button type="button" onClick={() => navigate('/want')}>
                Wishlist
              </button>
              <button type="button" onClick={() => navigate('/friends')} aria-label="Friends, shared shelves you follow">
                Friends
              </button>
              <button type="button" onClick={() => navigate('/stats')} aria-label="Reading stats">
                Reading stats
              </button>
              <button type="button" onClick={() => navigate('/series')} aria-label="Series shelf">
                Series shelf
              </button>
              {!emptyLibrary && (
                <button type="button" onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  setLibrarySegment('all');
                  setStatusFilter('to-read');
                }}>
                  To read in my library
                </button>
              )}
              <button type="button" onClick={() => navigate('/data')}>Import & export</button>
              {!emptyLibrary && (
                <>
                  <button type="button" onClick={() => navigate('/data#catalog-import')}>
                    Import from Goodreads or StoryGraph
                  </button>
                  <LibraryExportButtons books={books} shelves={shelves} />
                </>
              )}
            </nav>
          </details>
        )}
      </div>
      {!emptyLibrary && (
        <div className={s.compactStrip}>
          <dl className={s.compactStats}>
            <div>
              <dt>Books</dt>
              <dd>{insights.totalBooks}</dd>
            </div>
            <div>
              <dt>Reading</dt>
              <dd>{insights.readingCount}</dd>
            </div>
            <div>
              <dt>Finished</dt>
              <dd>{insights.readCount}</dd>
            </div>
            <div>
              <dt>
                <button type="button" className={s.statLink} aria-label="Review incomplete books"
                  onClick={() => {
                    clearFilters();
                    setReviewOnly(true);
                    setLibrarySegment('all');
                  }}>
                  Needs review
                </button>
              </dt>
              <dd>{insights.reviewCount}</dd>
            </div>
          </dl>
          {insights.reviewCount > 0 && (
            <p className={s.compactHint}>Needs review means a title, author, or ISBN still needs a quick check.</p>
          )}
        </div>
      )}

      {!emptyLibrary && !mvp && (
        <div className={s.segmentBar} role="tablist" aria-label="Library scope"
          onKeyDown={(event) => {
            const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
            const index = tabs.indexOf(event.target as HTMLButtonElement);
            const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length
              : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
            if (target < 0) return;
            event.preventDefault();
            tabs[target].focus();
            tabs[target].click();
          }}
        >
          {(['foryou', 'shelves', 'all'] as const).map((seg) => (
            <button
              key={seg}
              type="button"
              role="tab"
              aria-selected={librarySegment === seg}
              tabIndex={librarySegment === seg ? 0 : -1}
              className={`glass ${s.segmentBtn} ${librarySegment === seg ? s.segmentBtnActive : ''}`}
              onClick={() => {
                setLibrarySegment(seg);
                if (seg !== 'shelves') setLocateShelfView(false);
              }}
            >
              {seg === 'foryou' ? 'For you' : seg === 'shelves' ? 'Shelves' : 'All books'}
            </button>
          ))}
        </div>
      )}

      {(librarySegment === 'shelves' || (locateShelfView && mvp)) && !emptyLibrary && (
        <div ref={locateShelfRef}>
          {librarySegment === 'shelves' && <ShelfManager />}
          <PhysicalShelfMap
            books={books}
            locationRoom={locationRoom}
            locationCase={locationCase}
            locationShelf={locationShelf}
            highlightBookId={highlightBookId}
            onOpenBook={openBookById}
            onSelect={(next) => {
              setLocationRoom(next.locationRoom);
              setLocationCase(next.locationCase);
              setLocationShelf(next.locationShelf);
              resetActivePresets();
            }}
          />
          {locateShelfView && (librarySegment === 'shelves' || mvp) && (
            <VisualBookshelf
              books={locateShelfBooks}
              shelves={shelves}
              highlightBookId={highlightBookId}
              forceGroupBy="location"
              onActivateBookId={openBookById}
            />
          )}
          {librarySegment === 'shelves' && (locationRoom != null || locationCase != null || locationShelf != null) && (
            <button type="button" className={`glass ${s.primaryAction}`} onClick={() => setLibrarySegment('all')}>
              Show these books in All books
            </button>
          )}
        </div>
      )}

      {!emptyLibrary && librarySegment !== 'shelves' && (
        <>
          <div className={s.searchRow} ref={explorerRef}>
            <label className={s.searchWrap}>
              <Search size={16} className={s.searchIcon} />
              <span className="sr-only">Search library</span>
              <input
                ref={searchInputRef}
                type="search"
                aria-label="Search library"
                className={`${s.searchInput} glass`}
                value={searchTerm}
                onChange={(event) => {
                  setSearchTerm(event.target.value);
                  resetActivePresets();
                }}
                onBlur={() => rememberSearch(searchTerm)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') rememberSearch(searchTerm);
                }}
                placeholder="Search your books"
                title="Search by title, author, notes, series, ISBN, location or borrower"
              />
            </label>
            {(filterChips.length > 0 || advancedFilterCount > 0) && (
              <button type="button" className={s.clearBtn} onClick={clearFilters} aria-label="Clear filters">
                <RotateCcw size={16} aria-hidden /> Clear
              </button>
            )}
          </div>

          {recentSearches.length > 0 && (
            <div className={s.recentSearches}>
              <span className={s.sectionLabel}>Recent</span>
              <ul className={s.recentSearchList} aria-label="Recent searches">
                {recentSearches.map((term) => (
                  <li key={term}>
                    <button
                      type="button"
                      className={`glass ${s.filterBtn}`}
                      onClick={() => {
                        setSearchTerm(term);
                        resetActivePresets();
                      }}
                    >
                      {term}
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={`glass ${s.clearBtn}`}
                onClick={() => {
                  clearRecentLibrarySearches();
                  setRecentSearches([]);
                }}
              >
                Clear recent
              </button>
            </div>
          )}

          {filterChips.length > 0 && (
            <div className={s.activeFilters}>
              {filterChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  className={`glass ${s.activeFilterChip}`}
                  onClick={chip.onRemove}
                  aria-label={`Remove filter: ${chip.label}`}
                >
                  <span>{chip.label}</span>
                  <X size={14} className={s.chipDismissIcon} aria-hidden />
                </button>
              ))}
            </div>
          )}

          <div className={s.filterTools}>
            <div className={s.filterScroller}>
              <div className={s.filterRow} role="group" aria-label="Status filters">
                {STATUS_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={statusFilter === option.value}
                    className={`glass ${s.filterBtn} ${statusFilter === option.value ? s.viewBtnActive : ''}`}
                    onClick={() => {
                      setStatusFilter(option.value);
                      resetActivePresets();
                    }}
                  >
                    {option.icon}
                    {option.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`glass ${s.filterBtn} ${reviewOnly ? s.viewBtnActive : ''}`}
                  aria-pressed={reviewOnly}
                  title="Books missing a title, author, or a confirmed ISBN"
                  onClick={() => {
                    setReviewOnly(!reviewOnly);
                    resetActivePresets();
                  }}
                >
                  <Inbox size={14} />
                  Needs review
                </button>
                <button
                  type="button"
                  className={`glass ${s.filterBtn} ${lentOnly ? s.viewBtnActive : ''}`}
                  aria-pressed={lentOnly}
                  onClick={() => {
                    setLentOnly(!lentOnly);
                    resetActivePresets();
                  }}
                >
                  <BookmarkPlus size={14} />
                  Lent out
                </button>
              </div>
            </div>
            <button
              type="button"
              className={`glass ${s.filterToggle}`}
              aria-expanded={filtersOpen}
              aria-controls="library-advanced-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <Filter size={16} aria-hidden />
              Filters
              {advancedFilterCount > 0 && (
                <span className={s.filterBadge}>{advancedFilterCount}</span>
              )}
            </button>
          </div>

          {filtersOpen && (
          <div id="library-advanced-filters" className={s.filterPanel}>
            {seriesNames.length > 0 && (
              <label className={`glass ${s.filterBtn}`} style={{ padding: '0.35rem 0.65rem', gap: '0.35rem' }}>
                <Layers size={14} aria-hidden />
                <span className="sr-only">Filter by series</span>
                <select
                  className={s.seriesSelect}
                  aria-label="Filter by series"
                  value={seriesFilter ?? ''}
                  onChange={(event) => {
                    const v = event.target.value;
                    setSeriesFilter(v === '' ? null : v);
                    resetActivePresets();
                  }}
                >
                  <option value="">All series</option>
                  {seriesNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {showLocationFilters && (
              <>
                <label className={`glass ${s.filterBtn}`} style={{ padding: '0.35rem 0.65rem', gap: '0.35rem' }}>
                  <MapPin size={14} aria-hidden />
                  <span className="sr-only">Filter by room</span>
                  <select
                    className={s.seriesSelect}
                    aria-label="Filter by room"
                    value={locationSelectValue(locationRoom)}
                    onChange={(event) => applyLocationFromSelect('room', event.target.value)}
                  >
                    <option value="">All rooms</option>
                    {roomChoices.map((choice) => (
                      <option key={choice.value || UNASSIGNED_LOCATION_OPTION} value={choice.value || UNASSIGNED_LOCATION_OPTION}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`glass ${s.filterBtn}`} style={{ padding: '0.35rem 0.65rem', gap: '0.35rem' }}>
                  <span className="sr-only">Filter by case</span>
                  <select
                    className={s.seriesSelect}
                    aria-label="Filter by case"
                    value={locationSelectValue(locationCase)}
                    onChange={(event) => applyLocationFromSelect('case', event.target.value)}
                  >
                    <option value="">All cases</option>
                    {caseChoices.map((choice) => (
                      <option key={choice.value || UNASSIGNED_LOCATION_OPTION} value={choice.value || UNASSIGNED_LOCATION_OPTION}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`glass ${s.filterBtn}`} style={{ padding: '0.35rem 0.65rem', gap: '0.35rem' }}>
                  <span className="sr-only">Filter by shelf label</span>
                  <select
                    className={s.seriesSelect}
                    aria-label="Filter by shelf label"
                    value={locationSelectValue(locationShelf)}
                    onChange={(event) => applyLocationFromSelect('shelf', event.target.value)}
                  >
                    <option value="">All shelf labels</option>
                    {shelfChoices.map((choice) => (
                      <option key={choice.value || UNASSIGNED_LOCATION_OPTION} value={choice.value || UNASSIGNED_LOCATION_OPTION}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {shelves.length > 0 && (
              <>
                <button
                  type="button"
                  className={`glass ${s.filterBtn} ${!shelfFilter ? s.viewBtnActive : ''}`}
                  onClick={() => {
                    setShelfFilter(null);
                    resetActivePresets();
                  }}
                >
                  All Shelves
                </button>
                {shelves.map((shelf) => (
                  <button
                    key={shelf.id}
                    type="button"
                    className={`glass ${s.filterBtn} ${shelfFilter === shelf.id ? s.viewBtnActive : ''}`}
                    onClick={() => {
                      setShelfFilter(shelf.id);
                      resetActivePresets();
                    }}
                  >
                    {shelf.name}
                  </button>
                ))}
              </>
            )}
            <input
              type="number"
              min="0"
              value={minPages}
              onChange={(event) => {
                setMinPages(event.target.value);
                resetActivePresets();
              }}
              className={`${s.pageFilterInput} glass`}
              placeholder="Min pages"
              aria-label="Minimum page count"
            />
            <input
              type="number"
              min="0"
              value={maxPages}
              onChange={(event) => {
                setMaxPages(event.target.value);
                resetActivePresets();
              }}
              className={`${s.pageFilterInput} glass`}
              placeholder="Max pages"
              aria-label="Maximum page count"
            />
            <label className={`glass ${s.filterBtn}`} style={{ padding: '0.35rem 0.65rem', gap: '0.35rem' }}>
              <span className="sr-only">Filter by rating</span>
              <select
                className={s.seriesSelect}
                aria-label="Filter by rating"
                value={minRating ?? ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setMinRating(value === '' ? null : Number(value));
                  resetActivePresets();
                }}
              >
                <option value="">Any rating</option>
                <option value="5">5 stars</option>
                <option value="4">4 stars and up</option>
                <option value="3">3 stars and up</option>
                <option value="2">2 stars and up</option>
                <option value="1">1 star and up</option>
              </select>
            </label>
            <div className={s.sortRow}>
              <span className={s.sectionLabel}>
                <Filter size={14} />
                Sort
              </span>
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`glass ${s.sortBtn} ${sortBy === option.value ? s.viewBtnActive : ''}`}
                  onClick={() => setSortBy(option.value)}
                >
                  {option.label}
                </button>
              ))}
              <button type="button" className={`glass ${s.sortBtn}`} onClick={() => setSortAsc(!sortAsc)}>
                <ArrowUpDown size={14} />
                {sortAsc ? 'Ascending' : 'Descending'}
              </button>
            </div>
          </div>
          )}

          {!mvp && librarySegment !== 'foryou' && (
          <details className={s.presetTools}>
            <summary><BookmarkPlus size={16} aria-hidden /> Saved views and smart shelves <ChevronDown size={16} aria-hidden /></summary>
            <div className={s.savedTools}>
              <div className={s.presetGroup}>
                <div className={s.recentHeader}>
                  <span className={s.sectionLabel}>
                    <BookmarkPlus size={14} />
                    Saved views
                  </span>
                  <button type="button" className={`glass ${s.clearBtn}`} onClick={() => setShowSaveViewForm(!showSaveViewForm)}>
                    {showSaveViewForm ? 'Cancel' : 'Save current view'}
                  </button>
                </div>
                {showSaveViewForm && (
                  <div className={`glass ${s.inlineForm}`}>
                    <input
                      className={s.inlineInput}
                      type="text"
                      value={newViewName}
                      onChange={(event) => setNewViewName(event.target.value)}
                      placeholder="Weekend browsing"
                      aria-label="Saved view name"
                    />
                    <button type="button" className={`glass ${s.secondaryAction}`} onClick={saveCurrentView}>
                      Save view
                    </button>
                  </div>
                )}
                <div className={s.presetRow}>
                  {savedViews.length === 0 && <span className={s.filterCount}>No saved views yet.</span>}
                  {savedViews.map((view) => (
                    <div key={view.id} className={s.cardWrap}>
                      <button
                        type="button"
                        className={`glass ${s.presetChip} ${activeSavedViewId === view.id ? s.presetChipActive : ''}`}
                        onClick={() => applySavedView(view)}
                      >
                        {view.name}
                      </button>
                      <button
                        type="button"
                        className={s.chipRemove}
                        onClick={() => removeSavedView(view.id)}
                        aria-label={`Delete ${view.name}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className={s.presetGroup}>
                <div className={s.recentHeader}>
                  <span className={s.sectionLabel}>
                    <WandSparkles size={14} />
                    Smart shelves
                  </span>
                  <button type="button" className={`glass ${s.clearBtn}`} onClick={() => setShowSmartShelfForm(!showSmartShelfForm)}>
                    {showSmartShelfForm ? 'Cancel' : 'Create smart shelf'}
                  </button>
                </div>
                {showSmartShelfForm && (
                  <div className={`glass ${s.inlineForm}`}>
                    <input
                      className={s.inlineInput}
                      type="text"
                      value={newSmartShelfName}
                      onChange={(event) => setNewSmartShelfName(event.target.value)}
                      placeholder="Long reads to finish"
                      aria-label="Smart shelf name"
                    />
                    <button type="button" className={`glass ${s.secondaryAction}`} onClick={saveCurrentSmartShelf}>
                      Create shelf
                    </button>
                  </div>
                )}
                <div className={s.presetRow}>
                  {smartShelves.length === 0 && <span className={s.filterCount}>No smart shelves yet.</span>}
                  {smartShelves.map((smartShelf) => {
                    const matches = books.filter((book) => bookMatchesSmartShelf(book, smartShelf)).length;
                    return (
                      <div key={smartShelf.id} className={s.cardWrap}>
                        <button
                          type="button"
                          className={`glass ${s.presetChip} ${activeSmartShelfId === smartShelf.id ? s.presetChipActive : ''}`}
                          style={{ borderColor: `${smartShelf.color}55` }}
                          onClick={() => applySmartShelf(smartShelf)}
                        >
                          {smartShelf.name} · {matches}
                        </button>
                        <button
                          type="button"
                          className={s.chipRemove}
                          onClick={() => removeSmartShelf(smartShelf.id)}
                          aria-label={`Delete ${smartShelf.name}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </details>
          )}

        </>
      )}

      {librarySegment === 'foryou' && !emptyLibrary && filterChips.length === 0 && insights.recentlyAdded.length > 0 && (
        <div className={s.recentSection} aria-label="Recently added">
          <div className={s.recentHeader}>
            <h2 className={s.sectionLabel}>Recently added</h2>
          </div>
          <div className={s.recentRail}>
            {insights.recentlyAdded.slice(0, 8).map((book) => (
              <button
                key={book.id}
                type="button"
                className={`glass ${s.recentCard}`}
                onClick={() => setSelectedBook(book)}
              >
                <BookCover
                  coverImg={book.coverImg}
                  title={book.title}
                  author={book.author}
                  alt=""
                  className={s.recentCover}
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                />
                <div className={s.recentMeta}>
                  <strong>{book.title}</strong>
                  <span>{book.author}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {!emptyLibrary && filterChips.length === 0 && (mvp || librarySegment === 'foryou') && (
        <ReadNextFromShelf onOpenBook={setSelectedBook} />
      )}

      {librarySegment === 'foryou' && !emptyLibrary && filterChips.length === 0 && reviewBooks.length > 0 && (
        <div className={`glass ${s.reviewBanner}`}>
          <Inbox size={16} aria-hidden />
          <p>{pluralize(reviewBooks.length, 'book')} still {reviewBooks.length === 1 ? 'needs' : 'need'} a title, author, or ISBN check.</p>
          <button
            type="button"
            className={`glass ${s.clearBtn}`}
            onClick={() => {
              setReviewOnly(true);
              setLibrarySegment('all');
            }}
          >
            Review
          </button>
        </div>
      )}

      {!emptyLibrary && librarySegment !== 'shelves' && (
        <div className={s.header}>
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {`${filteredAndSorted.length} book${filteredAndSorted.length === 1 ? '' : 's'} match your filters.`}
          </div>
          <div>
            <h2 className={s.heading}>
              {librarySegment === 'foryou' ? 'Your books' : pluralize(filteredAndSorted.length, 'book')}
            </h2>
            {(seriesFilter || lentOnly || reviewOnly) && (
              <p className={s.resultsSummary}>
                {seriesFilter
                  ? `Showing ${pluralize(filteredAndSorted.length, 'book')} in ${seriesFilter}.`
                  : lentOnly
                    ? `Showing ${pluralize(filteredAndSorted.length, 'book')} that ${filteredAndSorted.length === 1 ? 'is' : 'are'} with someone else.`
                    : `Showing ${pluralize(filteredAndSorted.length, 'book')} that still ${filteredAndSorted.length === 1 ? 'needs' : 'need'} a metadata check.`}
              </p>
            )}
          </div>
          <div className={s.headerActions}>
            <div className={s.viewToggle} role="group" aria-label="Library layout">
              <button
                type="button"
                className={`${s.viewBtn} ${viewMode === 'grid' ? s.viewBtnActive : ''}`}
                aria-pressed={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
                aria-label="Show grid view"
                title="Grid"
              >
                <LayoutGrid size={16} aria-hidden />
                <span>Grid</span>
              </button>
              <button
                type="button"
                className={`${s.viewBtn} ${viewMode === 'masonry' ? s.viewBtnActive : ''}`}
                aria-pressed={viewMode === 'masonry'}
                onClick={() => setViewMode('masonry')}
                aria-label="Show cover columns view"
                title="Covers"
              >
                <Columns2 size={16} aria-hidden />
                <span>Covers</span>
              </button>
              <button
                type="button"
                className={`${s.viewBtn} ${viewMode === 'list' ? s.viewBtnActive : ''}`}
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                aria-label="Show list view"
                title="List"
              >
                <List size={16} aria-hidden />
                <span>List</span>
              </button>
              <button
                type="button"
                className={`${s.viewBtn} ${viewMode === 'bookshelf' ? s.viewBtnActive : ''}`}
                aria-pressed={viewMode === 'bookshelf'}
                onClick={() => setViewMode('bookshelf')}
                aria-label="Show bookshelf view"
                title="Bookshelf"
              >
                <Library size={16} aria-hidden />
                <span>Bookshelf</span>
              </button>
            </div>

            <button
              type="button"
              className={`glass ${s.iconBtn}`}
              onClick={() => setSelectionMode(!selectionMode)}
              aria-pressed={selectionMode}
            >
              <CheckSquare size={16} />
              {selectionMode ? 'Done selecting' : 'Select books'}
            </button>
            {mvp && (
              <>
                <button
                  type="button"
                  className={`glass ${s.manageBtn}`}
                  onClick={() => navigate('/data')}
                >
                  <Settings size={16} />
                  Import & export
                </button>
                <button
                  type="button"
                  className={`glass ${s.manageBtn}`}
                  onClick={() => navigate('/data#catalog-import')}
                >
                  Import from Goodreads or StoryGraph
                </button>
                <LibraryExportButtons books={books} shelves={shelves} className={`glass ${s.manageBtn}`} showIcon />
              </>
            )}
          </div>
        </div>
      )}

      {selectionMode && !emptyLibrary && librarySegment !== 'shelves' && (
        <div className={`glass ${s.bulkBar}`}>
          <div className={s.bulkSummary}>
            <strong>{selectedIds.length}</strong>
            <span>selected</span>
          </div>
          <div className={s.bulkActions}>
            <button type="button" className={`glass ${s.bulkBtn}`} onClick={toggleVisibleSelection}>
              Select visible
            </button>
            <button type="button" className={`glass ${s.bulkBtn}`} onClick={() => handleBulkStatus('reading')}>
              Mark reading
            </button>
            <button type="button" className={`glass ${s.bulkBtn}`} onClick={() => handleBulkStatus('read')}>
              Mark read
            </button>
            <button type="button" className={`glass ${s.bulkBtn}`} onClick={handleBulkResolveReview}>
              Resolve review
            </button>
            <select
              aria-label="Bulk assign shelf"
              className={`${s.bulkSelect} glass`}
              value={bulkShelfId}
              onChange={(event) => setBulkShelfId(event.target.value)}
            >
              <option value="">Assign shelf...</option>
              {shelves.map((shelf) => (
                <option key={shelf.id} value={shelf.id}>
                  {shelf.name}
                </option>
              ))}
            </select>
            <button type="button" className={`glass ${s.bulkBtn}`} onClick={handleBulkAssignShelf} disabled={!bulkShelfId}>
              Apply shelf
            </button>
            <input
              type="text"
              aria-label="Bulk location room"
              className={`${s.bulkSelect} glass`}
              value={bulkLocationRoom}
              onChange={(event) => setBulkLocationRoom(event.target.value)}
              placeholder="Room"
              list="bulk-location-rooms"
            />
            <input
              type="text"
              aria-label="Bulk location case"
              className={`${s.bulkSelect} glass`}
              value={bulkLocationCase}
              onChange={(event) => setBulkLocationCase(event.target.value)}
              placeholder="Case"
              list="bulk-location-cases"
            />
            <input
              type="text"
              aria-label="Bulk location shelf"
              className={`${s.bulkSelect} glass`}
              value={bulkLocationShelf}
              onChange={(event) => setBulkLocationShelf(event.target.value)}
              placeholder="Shelf"
              list="bulk-location-shelves"
            />
            <datalist id="bulk-location-rooms">
              {locationFilterChoices(books, 'locationRoom').map((choice) => (
                choice.value ? <option key={choice.value} value={choice.value} /> : null
              ))}
            </datalist>
            <datalist id="bulk-location-cases">
              {locationFilterChoices(books, 'locationCase').map((choice) => (
                choice.value ? <option key={choice.value} value={choice.value} /> : null
              ))}
            </datalist>
            <datalist id="bulk-location-shelves">
              {locationFilterChoices(books, 'locationShelf').map((choice) => (
                choice.value ? <option key={choice.value} value={choice.value} /> : null
              ))}
            </datalist>
            <button type="button" className={`glass ${s.bulkBtn}`} onClick={handleBulkAssignLocation}>
              Apply location
            </button>
            <button type="button" className={`glass ${s.bulkBtn} ${s.bulkDanger}`} onClick={() => void handleBulkDelete()}>
              <Trash2 size={14} />
              Delete selected
            </button>
          </div>
        </div>
      )}

      {emptyLibrary && (
        <div className={s.firstShelf}>
          <div className={s.shelfArt} aria-hidden="true">
            <div className={s.artBooks}>
              <i /><i /><i /><i /><i /><i /><i />
            </div>
            <span className={s.artFrame} />
          </div>
          <div className={s.firstShelfCopy}>
            <h2>Start your library</h2>
            <p>Point the camera at a row of books. Check the titles and choose which ones to keep.</p>
            <div className={s.emptyActions}>
              <button type="button" className={s.primaryAction} onClick={() => navigate('/scan?mode=shelf', { state: { returnOnShelfExit: true } })}>
                <ScanLine size={20} aria-hidden /> Live shelf
              </button>
              <button type="button" className={s.secondaryAction} onClick={scanMissingBook}>
                <Barcode size={19} aria-hidden /> Add your first book
              </button>
            </div>
          </div>
        </div>
      )}

      {emptyLibrary && (
        <div className={s.emptyImport}>
          <button type="button" className={s.manageBtn} onClick={() => navigate('/data#catalog-import')}>
            Import from Goodreads or StoryGraph
          </button>
          {mvp && (
            <button type="button" className={s.secondaryAction} onClick={() => navigate('/data')}>
              <Settings size={16} aria-hidden /> Import & export
            </button>
          )}
          <details>
            <summary>CSV templates <ChevronDown size={15} aria-hidden /></summary>
            <LibraryExportButtons books={books} shelves={shelves} className={s.secondaryAction} showIcon />
          </details>
        </div>
      )}

      {librarySegment !== 'shelves' && emptyFilteredResults && (
        <div className={`glass ${s.emptyState}`}>
          <div className={s.emptyIcon}>
            <Filter size={28} />
          </div>
          <h3>No books match those filters</h3>
          <p className={s.heroText}>Try widening the search, relaxing page limits, or clearing review-only mode.</p>
          <div className={s.emptyActions}>
            <button type="button" className={`glass ${s.primaryAction}`} onClick={scanMissingBook}>
              <ScanLine size={16} aria-hidden />
              Scan it
            </button>
            <button type="button" className={`glass ${s.secondaryAction}`} onClick={addSearchToWant}>
              <BookmarkPlus size={16} aria-hidden />
              Add to want to read
            </button>
            <button type="button" className={`glass ${s.clearBtn}`} onClick={clearFilters}>
              <RotateCcw size={16} aria-hidden />
              Reset filters
            </button>
          </div>
        </div>
      )}

      {librarySegment !== 'shelves' && !emptyLibrary && !emptyFilteredResults && (viewMode === 'grid' || viewMode === 'masonry') && (
        <div
          ref={gridParentRef}
          className={`glass ${s.virtualContainer} ${viewMode === 'masonry' ? s.virtualContainerMasonry : ''}`}
        >
          <div className={s.virtualInner} style={{ height: `${gridVirtualizer.getTotalSize()}px` }}>
            {gridVirtualizer.getVirtualItems().map((virtualRow) => {
              const rowBooks = filteredAndSorted.slice(
                virtualRow.index * effectiveGridColumns,
                virtualRow.index * effectiveGridColumns + effectiveGridColumns
              );
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={gridVirtualizer.measureElement}
                  className={s.gridRow}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    gridTemplateColumns: `repeat(${effectiveGridColumns}, minmax(0, 1fr))`,
                    transform: `translateY(${virtualRow.start - gridScrollMargin}px)`,
                  }}
                >
                  {rowBooks.map((book) => (
                    <div key={book.id} className={`${s.cardWrap} ${viewMode === 'masonry' ? s.cardWrapMasonry : ''}`}>
                      {selectionMode && (
                        <label className={`glass ${s.selectToggle}`}>
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(book.id)}
                            onChange={() => toggleBookSelection(book.id)}
                          />
                          Select
                        </label>
                      )}
                      <BookCard book={book} searchQuery={searchTerm} onActivateBookId={openBookById} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {librarySegment !== 'shelves' && !emptyLibrary && !emptyFilteredResults && viewMode === 'bookshelf' && !(locateShelfView && mvp) && (
        <VisualBookshelf
          books={filteredAndSorted}
          shelves={shelves}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          highlightBookId={highlightBookId}
          forceGroupBy={highlightBookId ? 'location' : undefined}
          onActivateBookId={openBookById}
        />
      )}

      {librarySegment !== 'shelves' && !emptyLibrary && !emptyFilteredResults && viewMode === 'list' && (
        <div ref={listParentRef} className={`glass ${s.virtualContainer}`}>
          <div className={s.virtualInner} style={{ height: `${virtualizer.getTotalSize()}px` }}>
            {virtualizer.getVirtualItems().map((virtualItem) => {
              const book = filteredAndSorted[virtualItem.index];
              if (!book) return null;
              const progress = getReadingProgressPercent(book);
              return (
                <div
                  key={virtualItem.key}
                  data-index={virtualItem.index}
                  ref={virtualizer.measureElement}
                  className={s.listRow}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualItem.start - listScrollMargin}px)`,
                  }}
                >
                  {selectionMode && (
                    <label className={s.listSelect} onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(book.id)}
                        onChange={() => toggleBookSelection(book.id)}
                      />
                    </label>
                  )}
                  <button type="button" className={s.listOpen} onClick={() => handleBookOpen(book)}>
                  <BookCover
                    coverImg={book.coverImg}
                    title={book.title}
                    author={book.author}
                    alt=""
                    className={s.listCover}
                    loading="lazy"
                    decoding="async"
                    fetchPriority="low"
                  />
                  <div className={s.listInfo}>
                    <div className={s.listTitle}>
                      <HighlightedText text={book.title} query={searchTerm} />
                    </div>
                    <div className={s.listAuthor}>
                      <HighlightedText text={book.author} query={searchTerm} />
                    </div>
                    {book.rating != null && (
                      <StarRating value={book.rating} readOnly size={12} label={`Rating for ${book.title}`} />
                    )}
                    <SearchMatchLines book={book} query={searchTerm} />
                    <div className={s.listMeta}>
                      <span>{book.pageCount > 0 ? `${book.pageCount} pages` : 'Page count unknown'}</span>
                      <span>{progress}% read</span>
                      {formatPhysicalLocation(book) && (
                        <span>
                          <HighlightedText text={formatPhysicalLocation(book)} query={searchTerm} />
                        </span>
                      )}
                      {book.needsReview && <span className={s.reviewBadgeInline}>Needs review</span>}
                      {isOnLoan(book) && (
                        <span className={isLoanOverdue(book) ? s.loanBadgeInline : s.reviewBadgeInline}>
                          <HighlightedText
                            text={isLoanOverdue(book) ? `Overdue · ${book.loan?.borrowerName || book.lentTo}` : `Lent to ${book.loan?.borrowerName || book.lentTo}`}
                            query={searchTerm}
                          />
                        </span>
                      )}
                    </div>
                  </div>
                  </button>
                  <LocateOnShelfButton book={book} />
                  <span className={`status-badge status-${book.status} ${s.listStatus}`}>
                    {book.status === 'to-read' ? 'Want to read' : book.status === 'dnf' ? 'DNF' : book.status === 'reading' ? 'Reading' : 'Read'}
                  </span>
                  <div className={s.listStatusChips}>
                    <button
                      type="button"
                      className={`${s.listStatusChip} ${book.status === 'to-read' ? s.listStatusChipActive : ''}`}
                      onClick={() => updateBookStatus(book.id, 'to-read')}
                      aria-pressed={book.status === 'to-read'}
                      aria-label={`Mark ${book.title} as want to read`}
                    >
                      <Clock size={12} />
                    </button>
                    <button
                      type="button"
                      className={`${s.listStatusChip} ${book.status === 'reading' ? s.listStatusChipActive : ''}`}
                      onClick={() => updateBookStatus(book.id, 'reading')}
                      aria-pressed={book.status === 'reading'}
                      aria-label={`Mark ${book.title} as reading`}
                    >
                      <BookOpen size={12} />
                    </button>
                    <button
                      type="button"
                      className={`${s.listStatusChip} ${book.status === 'read' ? s.listStatusChipActive : ''}`}
                      onClick={() => updateBookStatus(book.id, 'read')}
                      aria-pressed={book.status === 'read'}
                      aria-label={`Mark ${book.title} as read`}
                    >
                      <CheckCircle size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {freshSelectedBook && (
        <BookDetail
          key={freshSelectedBook.id}
          book={freshSelectedBook}
          onClose={() => setSelectedBook(null)}
        />
      )}
    </section>
  );
}
