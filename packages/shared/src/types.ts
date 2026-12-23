export interface BookEntry {
  id: string;
  isbn: string;
  /** True when the book was added by photo only (no ISBN). isbn will be photo-{uuid}. */
  isPhotoOnly?: boolean;
  title: string;
  author: string;
  pageCount: number;
  amazonLink: string;
  coverImg: string;
  status: 'to-read' | 'reading' | 'read' | 'dnf';
  notes: string;
  dateAdded: string;
  shelfIds: string[];
  needsReview?: boolean;
  reviewReason?: string;
  pagesFinished?: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  lastProgressAt?: string | null;
  /** Optional series / collection label (e.g. "The Expanse"). */
  seriesName?: string;
  /**
   * Volume number within the series, when known.
   * `null` means this device cleared the volume. An omitted key means it was never stored.
   */
  seriesIndex?: number | null;
  /** Short quotes or reading notes kept as separate lines. */
  highlights?: string[];
  /**
   * Whole-star rating from 1 to 5.
   * `null` means this device cleared the rating. An omitted key means it was never stored.
   * Older cloud rows have no rating.
   */
  rating?: number | null;
  /** Which provider supplied this book's metadata (Phase 26). */
  metadataSource?: MetadataSource;
  /** Fields that Google Books and Open Library disagreed on at lookup time. */
  metadataConflicts?: MetadataConflict[];
  /**
   * Per-field flag indicating the user has manually edited that field.
   * A subsequent "Refresh metadata" must not overwrite flagged fields.
   */
  userEditedFields?: UserEditedFields;
  /** @deprecated Use userEditedFields — kept for legacy rows. */
  metadataUserEdited?: UserEditedFields;
  /** Snapshots from Google Books and Open Library for conflict resolution. */
  metadataPeers?: BookMetadataPeers;
  /** Schema version of this book entry; bumped when migrations are added. */
  schemaVersion?: number;
  /**
   * Current loan snapshot, kept in sync with the open ledger row.
   * Null when this copy is not out. Older libraries simply omit it.
   */
  loan?: BookLoan | null;
  /** Who has this copy now, or who had it last. Empty when it has never been lent. */
  lentTo?: string;
  /** ISO time the current or most recent loan started. Empty when never lent. */
  lentAt?: string;
  /** Due date (YYYY-MM-DD) for the current or most recent loan. Empty when unset. */
  dueAt?: string;
  /** ISO time the most recent loan was returned. Empty while it is still out, or never lent. */
  returnedAt?: string;
  /** Lending history, oldest first. Empty when the book has never been lent. */
  loanLedger?: LoanLedgerEntry[];
  /** Physical room where this copy lives. Empty when unassigned. */
  locationRoom?: string;
  /** Physical bookcase within the room. Empty when unassigned. */
  locationCase?: string;
  /** Shelf number or label within the case. Empty when unassigned. */
  locationShelf?: string;
  /**
   * When true, public share links omit this book.
   * Missing on older libraries means the book is still shared.
   */
  hideFromShare?: boolean;
}

export interface BookLoan {
  borrowerName: string;
  lentAt: string;
  dueAt?: string | null;
}

/** One lending-ledger row. Empty strings mean "not set". */
export interface LoanLedgerEntry {
  lentTo: string;
  lentAt: string;
  dueAt: string;
  returnedAt: string;
}

export interface MetadataPeerSnapshot {
  title?: string;
  author: string;
  pageCount: number;
  thumbnail?: string;
}

export interface BookMetadataPeers {
  google?: MetadataPeerSnapshot;
  openLibrary?: MetadataPeerSnapshot;
}

export interface BookMetadata {
  title: string;
  authors: string[];
  pageCount: number;
  thumbnail: string;
  isbn: string;
  source: MetadataSource;
  matchedIsbn?: string;
  editionFallback?: boolean;
  conflicts?: MetadataProviderConflict[];
}

export interface MetadataProviderConflict {
  source: MetadataSource;
  title: string;
  authors: string[];
  pageCount: number;
  thumbnail: string;
  isbn: string;
  reasons: string[];
}

export interface BookLookupResult {
  title: string;
  authors: string[];
  pageCount: number;
  thumbnail: string;
  isbn: string;
  metadataSource: MetadataSource;
  google: BookMetadata | null;
  openLibrary: BookMetadata | null;
}

export interface MetadataLookupPayload {
  meta: BookMetadata;
  google: BookMetadata | null;
  openLibrary: BookMetadata | null;
}

export type MetadataSource = 'google_books' | 'open_library' | 'manual';

/** A field-level disagreement between Google Books and Open Library for the same ISBN. */
export interface MetadataConflict {
  field: 'author' | 'pageCount' | 'title';
  googleBooks?: string | number;
  openLibrary?: string | number;
}

export interface UserEditedFields {
  title?: boolean;
  author?: boolean;
  pageCount?: boolean;
  coverImg?: boolean;
}

export const METADATA_SOURCE_LABEL: Record<MetadataSource, string> = {
  google_books: 'Google Books',
  open_library: 'Open Library',
  manual: 'Manual entry',
};

export interface Shelf {
  id: string;
  name: string;
  color: string;
}

export interface SmartShelf {
  id: string;
  name: string;
  color: string;
  searchTerm?: string;
  statusFilter?: BookEntry['status'] | 'all';
  minPageCount?: number | null;
  maxPageCount?: number | null;
  reviewOnly?: boolean;
  locationRoom?: string | null;
  locationCase?: string | null;
  locationShelf?: string | null;
}

export interface SavedView {
  id: string;
  name: string;
  searchTerm: string;
  statusFilter: BookEntry['status'] | 'all';
  shelfId: string | null;
  sortBy: ProfilePreferences['librarySortBy'];
  sortAsc: boolean;
  smartShelfId?: string | null;
  reviewOnly?: boolean;
  minPageCount?: number | null;
  maxPageCount?: number | null;
  locationRoom?: string | null;
  locationCase?: string | null;
  locationShelf?: string | null;
}

export interface ReadingSession {
  id: string;
  bookId: string;
  durationMin: number;
  pagesRead: number;
  date: string;
}

export const SHELF_COLORS = [
  '#6366f1', // indigo
  '#f43f5e', // rose
  '#22c55e', // green
  '#f59e0b', // amber
  '#06b6d4', // cyan
  '#a855f7', // purple
  '#ec4899', // pink
  '#14b8a6', // teal
  '#ef4444', // red
  '#3b82f6', // blue
] as const;

/** User profile preferences stored per-profile (local or cloud). */
export interface ProfilePreferences {
  theme: 'light' | 'dark' | 'system' | 'high-contrast';
  librarySortBy: 'title' | 'author' | 'dateAdded' | 'pageCount' | 'rating';
  librarySortAsc: boolean;
  libraryViewMode: 'grid' | 'list' | 'masonry' | 'bookshelf';
  libraryStatusFilter: 'all' | 'to-read' | 'reading' | 'read' | 'dnf';
  batchModeDefault: boolean;
  showStatsDefault: boolean;
  showShelvesDefault: boolean;
  onboardingCompleted: boolean;
  smartShelves: SmartShelf[];
  savedViews: SavedView[];
  /** Target finished books this calendar year; null disables the goal. */
  readingGoalBooksPerYear: number | null;
  /** Target pages finished this calendar year; null disables the goal. */
  readingGoalPagesPerYear: number | null;
  /** When true, warn before adding a second copy of the same ISBN. */
  warnOnDuplicateIsbn: boolean;
  /** Consecutive days with reading activity. */
  currentStreak: number;
  /** All-time best streak. */
  longestStreak: number;
  /** ISO date string (YYYY-MM-DD) of the last day reading activity was recorded. */
  lastStreakDate: string | null;
  /** When true, anonymous usage analytics are recorded locally. Opt-in. */
  analyticsOptIn: boolean;
}

export const DEFAULT_PREFERENCES: ProfilePreferences = {
  theme: 'dark',
  librarySortBy: 'dateAdded',
  librarySortAsc: false,
  libraryViewMode: 'grid',
  libraryStatusFilter: 'all',
  batchModeDefault: false,
  showStatsDefault: false,
  showShelvesDefault: false,
  onboardingCompleted: false,
  smartShelves: [],
  savedViews: [],
  readingGoalBooksPerYear: null,
  readingGoalPagesPerYear: null,
  warnOnDuplicateIsbn: true,
  currentStreak: 0,
  longestStreak: 0,
  lastStreakDate: null,
  analyticsOptIn: false,
};
