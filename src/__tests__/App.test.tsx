import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ToastProvider } from '../components/Toast';
import { useBookStore } from '../store/useBookStore';
import { useAuthStore } from '../store/useAuthStore';
import { useProfileStore } from '../store/useProfileStore';
import { useSyncQueue } from '../store/useSyncQueue';
import { useAnalyticsStore } from '../store/useAnalyticsStore';
import { DEFAULT_PREFERENCES } from '../types';
import type { BookEntry } from '../types';
import { uiContracts } from '../testing/uiContracts';
import { requestLibraryCloudRefresh } from '../hooks/libraryCloudRefresh';
import { clearOfflineScanQueue } from '../offline/scanQueueService';
import { resetScanShelfTagStore, useScanShelfTagStore } from '../store/useScanShelfTagStore';

const {
  lookupByIsbn,
  takeLookupMiss,
  mergeSync,
  pullBooks,
  pushBooks,
  isSupabaseConfigured,
  onlineState,
} = vi.hoisted(() => ({
  lookupByIsbn: vi.fn(),
  takeLookupMiss: vi.fn(() => null as 'network' | 'not_found' | null),
  mergeSync: vi.fn(),
  pullBooks: vi.fn(),
  pushBooks: vi.fn(),
  isSupabaseConfigured: vi.fn(() => false),
  onlineState: {
    online: true,
    justReconnected: false,
    clearReconnected: vi.fn(),
  },
}));

vi.mock('../hooks/useBookLookup.ts', () => ({
  useBookLookup: () => ({
    lookupByIsbn,
    takeLookupMiss,
    loading: Boolean((globalThis as { __lookupLoading?: boolean }).__lookupLoading),
    error: ((globalThis as { __lookupError?: string | null }).__lookupError) ?? null,
  }),
}));

vi.mock('../lib/syncBooks.ts', () => ({
  mergeSync: (...args: unknown[]) => mergeSync(...args),
  pullBooks: (...args: unknown[]) => pullBooks(...args),
  pushBooks: (...args: unknown[]) => pushBooks(...args),
  deleteScannedBook: vi.fn().mockResolvedValue(true),
}));

vi.mock('../lib/supabase.ts', () => ({
  supabase: null,
  isSupabaseConfigured: () => isSupabaseConfigured(),
}));

vi.mock('../hooks/useOnlineStatus.ts', () => ({
  useOnlineStatus: () => onlineState,
}));

vi.mock('../components/Scanner.tsx', () => ({
  default: (props: {
    initialMode?: string;
    shelfFile?: File | null;
    onExitShelf?: () => void;
    onScan: (isbn: string, options?: { allowReview?: boolean; source?: string }) => void;
    onPhotoCapture: (dataUrl: string) => void;
    onViewLibrary: (isbn?: string) => void;
    onOpenSupport: () => void;
    onOpenPrivacy: () => void;
    onNeedManualIsbn?: () => void;
    onEditIsbn?: (isbn: string) => void;
    onLiveAutoAdd?: (request: { title: string; author: string; isbn: string; confidence: number }) => Promise<unknown>;
    onShelfImport?: (items: Array<{
      id: string;
      title: string;
      author: string;
      isbn: string;
      pageCount: number;
      coverImg: string;
      previewUrl: string;
      confidence: number;
      decision: 'accept' | 'reject';
      metadataSource: 'manual';
      detectionMethod: 'barcode';
      needsReview: boolean;
      reviewReason: string;
      rawText: string;
    }>) => boolean | void;
  }) => (
    <div data-testid="mock-scanner" data-mode={props.initialMode} data-photo={props.shelfFile?.name}>
      <button type="button" onClick={props.onExitShelf}>Exit shelf</button>
      <button type="button" onClick={() => props.onScan('9780141036144')}>scan-valid</button>
      <button type="button" onClick={() => props.onScan('978-0-141-03614-4')}>scan-hyphenated</button>
      <button type="button" onClick={() => props.onScan('123')}>scan-invalid</button>
      <button type="button" onClick={() => props.onScan('123', { allowReview: true, source: 'manual' })}>
        scan-invalid-review
      </button>
      <button type="button" onClick={() => props.onScan('9780141036144', { source: 'manual' })}>
        scan-manual
      </button>
      <button type="button" onClick={() => props.onPhotoCapture('data:image/png;base64,abc')}>
        capture-photo
      </button>
      <button type="button" onClick={() => props.onViewLibrary('9780141036144')}>view-isbn</button>
      <button type="button" onClick={() => props.onViewLibrary()}>view-library</button>
      <button type="button" onClick={props.onOpenSupport}>open-support</button>
      <button type="button" onClick={props.onOpenPrivacy}>open-privacy</button>
      <button type="button" onClick={() => props.onNeedManualIsbn?.()}>need-manual</button>
      <button type="button" onClick={() => props.onEditIsbn?.('9780141036144')}>edit-isbn</button>
      <button
        type="button"
        onClick={() => props.onShelfImport?.([{
          id: 'row-1',
          title: 'Shelf Title',
          author: 'Shelf Author',
          isbn: '9780141036144',
          pageCount: 100,
          coverImg: '',
          previewUrl: '',
          confidence: 0.9,
          decision: 'accept',
          metadataSource: 'manual',
          detectionMethod: 'barcode',
          needsReview: false,
          reviewReason: '',
          rawText: '',
        }, {
          id: 'row-2',
          title: 'Second Shelf',
          author: 'Shelf Author',
          isbn: '9780441172719',
          pageCount: 200,
          coverImg: '',
          previewUrl: '',
          confidence: 0.8,
          decision: 'accept',
          metadataSource: 'manual',
          detectionMethod: 'barcode',
          needsReview: false,
          reviewReason: '',
          rawText: '',
        }])}
      >
        import-shelf
      </button>
      <button type="button" onClick={() => props.onShelfImport?.([])}>import-shelf-empty</button>
      <button
        type="button"
        onClick={() => {
          void props.onLiveAutoAdd?.({
            title: 'Live Look Book',
            author: 'Live Author',
            isbn: '9780544003415',
            confidence: 0.95,
          });
        }}
      >
        live-auto-add
      </button>
    </div>
  ),
}));

vi.mock('@tanstack/react-virtual', () => ({
  useWindowVirtualizer: ({ count }: { count: number }) => ({
    options: { scrollMargin: 0 },
    getTotalSize: () => count * 76,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({
        index: i,
        start: i * 76,
        size: 76,
        key: i,
      })),
  }),
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 76,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({
        index: i,
        start: i * 76,
        size: 76,
        key: i,
      })),
  }),
}));

vi.mock('../components/LibraryList.tsx', () => ({
  default: function MockLibraryList(props: {
    onStartScanning?: () => void;
    initialOpenIsbn?: string | null;
    initialOpenId?: string | null;
    onOpenComplete?: () => void;
    initialSeriesFilter?: string | null;
  }) {
    return (
      <div data-testid="mock-library">
        <span>open-isbn:{props.initialOpenIsbn ?? ''}</span>
        <span>open-id:{props.initialOpenId ?? ''}</span>
        <span>series:{props.initialSeriesFilter ?? ''}</span>
        <button type="button" onClick={props.onStartScanning}>start-scanning</button>
        <button type="button" onClick={props.onOpenComplete}>finish-open</button>
      </div>
    );
  },
}));

vi.mock('../components/HomeFeed.tsx', () => ({
  default: () => <div data-testid="mock-home">Home feed stub</div>,
}));

vi.mock('../components/DataManagement.tsx', () => ({
  default: (props: { onClose?: () => void }) => (
    <div data-testid="mock-data">
      <button type="button" onClick={props.onClose}>close-data</button>
    </div>
  ),
}));

vi.mock('../components/ProfileSettings.tsx', () => ({
  default: () => <div data-testid="mock-profile">Profile stub</div>,
}));

vi.mock('../components/PasswordReset.tsx', () => ({
  default: (props: { onComplete: () => void }) => (
    <div data-testid="mock-password-reset">
      <button type="button" onClick={props.onComplete}>finish-recovery</button>
    </div>
  ),
}));

vi.mock('../components/ReadingCalendarPage.tsx', () => ({
  default: () => <div data-testid="mock-calendar">Reading calendar stub</div>,
}));

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'book-1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const fakeUser = { id: 'user-1', email: 'reader@example.com' };

function renderApp(initialPath = '/home') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </MemoryRouter>,
  );
}

async function clickAndSettle(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function resetStores() {
  localStorage.clear();
  sessionStorage.clear();
  useBookStore.setState({ books: [], shelves: [], ownerId: null, ownerUnassigned: false, librariesByAccount: {} });
  resetScanShelfTagStore();
  useAuthStore.setState({
    user: null,
    session: null,
    profile: null,
    loading: false,
    error: null,
    magicLinkSent: false,
    confirmationPending: false,
    recoveryMode: false,
    pendingCloudLink: false,
    authReturnPath: null,
    initialize: vi.fn().mockResolvedValue(undefined),
  });
  useProfileStore.setState({
    preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true },
    loadFromCloud: vi.fn().mockResolvedValue(undefined),
    saveToCloud: vi.fn().mockResolvedValue(undefined),
  });
  useSyncQueue.getState().reset();
  useAnalyticsStore.setState({ events: [] });
  await clearOfflineScanQueue();
  lookupByIsbn.mockReset();
  takeLookupMiss.mockReset();
  takeLookupMiss.mockReturnValue(null);
  mergeSync.mockReset();
  pullBooks.mockReset();
  pullBooks.mockResolvedValue(null);
  pushBooks.mockReset();
  isSupabaseConfigured.mockReturnValue(false);
  onlineState.online = true;
  onlineState.justReconnected = false;
  onlineState.clearReconnected.mockReset();
  lookupByIsbn.mockResolvedValue({
    title: 'The Great Gatsby',
    authors: ['F. Scott Fitzgerald'],
    pageCount: 180,
    thumbnail: 'https://example.com/cover.jpg',
    isbn: '9780141036144',
    source: 'google_books',
  });
  mergeSync.mockResolvedValue(null);
  pushBooks.mockResolvedValue(true);
  (globalThis as { __lookupLoading?: boolean }).__lookupLoading = false;
  (globalThis as { __lookupError?: string | null }).__lookupError = null;
}

describe('App', () => {
  beforeEach(async () => {
    await resetStores();
    window.scrollTo = vi.fn();
    try {
      vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    } catch {
      // jsdom may not allow spying on location.reload
    }
    window.history.replaceState(null, '', '/');
    window.location.hash = '';
    if (!window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: String(query).includes('reduce'),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
        })),
      });
    }
    if (typeof globalThis.requestIdleCallback === 'undefined') {
      globalThis.requestIdleCallback = ((cb: IdleRequestCallback) => {
        cb({ didTimeout: false, timeRemaining: () => 1 } as IdleDeadline);
        return 1;
      }) as typeof requestIdleCallback;
      globalThis.cancelIdleCallback = vi.fn();
    }
  });

  afterEach(() => {
    window.location.hash = '';
  });

  it('opens the reading calendar route', async () => {
    renderApp('/calendar');
    expect(await screen.findByTestId('mock-calendar')).toBeInTheDocument();
  });

  it('renders branding, skip link, and main navigation', async () => {
    renderApp('/home');
    expect(screen.getByRole('link', { name: /Skip to main content/ })).toBeInTheDocument();
    expect(screen.getByTestId(uiContracts.navTabTestId('home'))).toBeInTheDocument();
    expect(screen.getByTestId(uiContracts.navTabTestId('scan'))).toBeInTheDocument();
    expect(screen.getByTestId(uiContracts.navTabTestId('library'))).toBeInTheDocument();
    expect(screen.getByTestId(uiContracts.navTabTestId('profile'))).toBeInTheDocument();
    expect(await screen.findByTestId('mock-home')).toBeInTheDocument();
  });

  it('announces skip-to-main and focuses the landmark', async () => {
    renderApp('/home');
    fireEvent.click(screen.getByRole('link', { name: /Skip to main content/ }));
    await waitFor(() => {
      expect(document.getElementById('main-content')).toHaveFocus();
    });
  });

  it('keeps trust links off the home feed and opens them from profile', async () => {
    renderApp('/home');
    expect(screen.queryByRole('button', { name: 'About' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Release /)).not.toBeInTheDocument();
    expect(screen.queryByText(/Offline-first book tracking/)).not.toBeInTheDocument();

    const profile = screen.getByTestId(uiContracts.navTabTestId('profile'));
    fireEvent.focus(profile);
    await clickAndSettle(profile);
    expect(screen.getByTestId('mock-profile')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'About' }));
    expect(await screen.findByRole('heading', { name: /A faster way to catalog real books/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'What happens to your data' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Terms' }));
    expect(await screen.findByRole('heading', { name: /Simple rules for using the site/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to app/ }));
    expect(await screen.findByTestId(uiContracts.scannerManualInputTestId)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'About' })).not.toBeInTheDocument();
  });

  it('focuses the ISBN field from the home empty-state link', async () => {
    renderApp('/scan?focus=isbn');
    const input = await screen.findByRole('textbox', { name: 'Enter ISBN manually' });
    await waitFor(() => {
      expect(input).toHaveFocus();
    });
  });

  it('migrates hash public URLs and book deep links', async () => {
    window.location.hash = '#privacy';
    renderApp('/home');
    expect(await screen.findByRole('heading', { name: /Your library stays yours/ })).toBeInTheDocument();
  });

  it('adds a scanned book when metadata is found', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    renderApp('/scan');
    expect(await screen.findByTestId('mock-scanner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    await waitFor(() => {
      expect(useBookStore.getState().books).toHaveLength(1);
    });
    expect(useBookStore.getState().books[0].title).toBe('The Great Gatsby');
  });

  it('rejects an invalid ISBN without review permission', async () => {
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-invalid' }));
    expect(await screen.findByText(/That ISBN looks incomplete/)).toBeInTheDocument();
    expect(useBookStore.getState().books).toHaveLength(0);
  });

  it('adds an invalid ISBN for review when allowed', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-invalid-review' }));
    await waitFor(() => {
      expect(useBookStore.getState().books[0]?.needsReview).toBe(true);
    });
    expect(useBookStore.getState().books[0].title).toBe('Review ISBN Entry');
  });

  it('offers to open a duplicate ISBN already in the library', async () => {
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText('Book already in library')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open in library' }));
    expect(screen.queryByText('Book already in library')).not.toBeInTheDocument();
  });

  it('dismisses the duplicate dialog without navigating', async () => {
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText('Book already in library')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByTestId('mock-scanner')).toBeInTheDocument();
  });

  it('keeps scanning in batch mode when a duplicate is found', async () => {
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText('Already in your library. Keep scanning.')).toBeInTheDocument();
    expect(screen.getByTestId('mock-scanner')).toBeInTheDocument();
  });

  it('adds a book without metadata when the user confirms', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    lookupByIsbn.mockResolvedValueOnce(null);
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText('No metadata found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }));
    await waitFor(() => {
      expect(useBookStore.getState().books[0]?.title).toBe('Unknown Title');
    });
    expect(useBookStore.getState().books[0].needsReview).toBe(true);
  });

  it('toasts an error when metadata is missing and the user cancels', async () => {
    lookupByIsbn.mockResolvedValueOnce(null);
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText('No metadata found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('No metadata found for that ISBN.')).toBeInTheDocument();
  });

  it('saves a scan when the lookup fails while the browser still says online', async () => {
    lookupByIsbn.mockResolvedValueOnce(null);
    takeLookupMiss.mockReturnValueOnce('network');
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText(/^Saved on this device/i)).toBeInTheDocument();
    expect(screen.queryByText('No metadata found')).not.toBeInTheDocument();
    expect(useBookStore.getState().books).toHaveLength(0);
    expect(await screen.findByTestId('scan-queue-indicator')).toHaveAttribute('data-state', 'pending');
  });

  it('saves a scan when lookup fails instead of dropping it', async () => {
    lookupByIsbn.mockRejectedValueOnce(new Error('network'));
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText(/^Saved on this device/i)).toBeInTheDocument();
    expect(useBookStore.getState().books).toHaveLength(0);
    expect(await screen.findByTestId('scan-queue-indicator')).toHaveAttribute('data-state', 'pending');
  });

  it('adds a photo-only book and opens it in the library', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'capture-photo' }));
    await waitFor(() => {
      expect(useBookStore.getState().books[0]?.isPhotoOnly).toBe(true);
    });
  });

  it('warns when photo capture cloud sync fails', async () => {
    useAuthStore.setState({ user: fakeUser as never });
    onlineState.online = true;
    pushBooks.mockRejectedValueOnce(new Error('offline'));
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'capture-photo' }));
    expect(await screen.findByText('Cloud sync failed. Changes saved locally.')).toBeInTheDocument();
  });

  it('stays on the scanner after adding a book and can open it', async () => {
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByRole('button', { name: 'Scan another' })).toBeInTheDocument();
    expect(screen.getAllByText('Added The Great Gatsby').length).toBeGreaterThan(0);
    expect(screen.getByTestId('mock-scanner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'View' }));
    expect(await screen.findByTestId('mock-library')).toBeInTheDocument();
    expect(screen.getByText('open-isbn:9780141036144')).toBeInTheDocument();
  });

  it('clears the scan-another prompt without leaving the scanner', async () => {
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Scan another' }));
    expect(screen.queryByRole('button', { name: 'Scan another' })).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-scanner')).toBeInTheDocument();
  });

  it('summarizes a batch session when leaving the scanner', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    await screen.findByRole('button', { name: 'Scan another' });
    fireEvent.click(screen.getByTestId(uiContracts.navTabTestId('profile')));
    expect(await screen.findByText(/Batch complete — you added 1 book this session/)).toBeInTheDocument();
  });

  it('toggles batch mode from the scan header', async () => {
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    const toggle = screen.getByRole('button', { name: /Batch add/ });
    fireEvent.click(toggle);
    expect(useProfileStore.getState().preferences.batchModeDefault).toBe(true);
  });

  it('shows lookup errors on the scan view', async () => {
    (globalThis as { __lookupError?: string | null }).__lookupError = 'ISBN service unavailable';
    renderApp('/scan');
    expect(await screen.findByText('ISBN service unavailable')).toBeInTheDocument();
  });

  it.each([
    [/Live shelf.*Start scan/, 'shelf'],
    [/Scan barcode/, 'barcode'],
    [/Read a spine/, 'ocr'],
  ] as const)('waits for the reader to choose %s before mounting the camera', async (name, mode) => {
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Scan books' })).toBeInTheDocument();
    expect(screen.queryByTestId('mock-scanner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name }));
    expect(await screen.findByTestId('mock-scanner')).toHaveAttribute('data-mode', mode);
    if (mode === 'shelf') {
      fireEvent.click(screen.getByRole('button', { name: 'Exit shelf' }));
      expect(await screen.findByRole('heading', { name: 'Scan books' })).toBeInTheDocument();
    }
  });

  it('passes a selected photo to shelf review and clears it on exit', async () => {
    renderApp('/');
    const file = new File(['sample'], 'shelf.jpg', { type: 'image/jpeg' });
    fireEvent.change(await screen.findByTestId('start-shelf-photo'), { target: { files: [file] } });
    expect(await screen.findByTestId('mock-scanner')).toHaveAttribute('data-photo', 'shelf.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Exit shelf' }));
    expect(await screen.findByTestId('start-shelf-photo')).toHaveValue('');
    expect(screen.queryByTestId('mock-scanner')).not.toBeInTheDocument();
  });

  it('links recently added books to their library details', async () => {
    useBookStore.setState({ books: [makeBook({ title: 'A recent title', id: 'id/one' })], shelves: [] });
    renderApp('/');
    expect(await screen.findByRole('link', { name: /A recent title/ })).toHaveAttribute('href', '/library?id=id%2Fone');
  });

  it('opens support and privacy from the scanner stubs', async () => {
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'open-support' }));
    expect(await screen.findByRole('heading', { name: /Help for scanning/ })).toBeInTheDocument();
  });

  it('copies and downloads support diagnostics from the support page', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-diagnostics');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    renderApp('/profile');
    fireEvent.click(screen.getByRole('button', { name: 'Support' }));
    expect(await screen.findByRole('heading', { name: /Help for scanning/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Copy diagnostics/ }));
    expect(await screen.findByText(/Diagnostics copied/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Download JSON/ }));
    expect(await screen.findByText(/Diagnostics downloaded/)).toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalled();
    clickSpy.mockRestore();
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it('closes data management back to profile', async () => {
    renderApp('/data');
    expect(await screen.findByTestId('mock-data')).toBeInTheDocument();
    await clickAndSettle(screen.getByRole('button', { name: 'close-data' }));
    expect(screen.getByTestId('mock-profile')).toBeInTheDocument();
  });

  it('redirects unknown routes to the scan screen', async () => {
    renderApp('/not-a-real-route');
    expect(await screen.findByRole('heading', { name: 'Scan books' })).toBeInTheDocument();
  });

  it('offers manual entry from the default screen', async () => {
    renderApp('/');
    expect(await screen.findByTestId(uiContracts.scannerManualInputTestId)).toBeInTheDocument();
  });

  it('offers to merge local books on first sign-in and keeps them if declined', async () => {
    useBookStore.setState({ books: [makeBook({ title: 'Local only' })], shelves: [] });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    renderApp('/home');
    expect(await screen.findByRole('dialog', { name: /add this device/i })).toBeInTheDocument();
    expect(mergeSync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /not now/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /add this device/i })).not.toBeInTheDocument();
    });
    expect(useBookStore.getState().books[0]?.title).toBe('Local only');
    expect(mergeSync).not.toHaveBeenCalled();
  });

  it('merges local books into the account and keeps both copies', async () => {
    useBookStore.setState({ books: [makeBook({ id: 'local', title: 'Local only' })], shelves: [] });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    mergeSync.mockResolvedValue({
      books: [
        makeBook({ id: 'local', title: 'Local only' }),
        makeBook({ id: 'cloud', title: 'From cloud', isbn: '9780441172719' }),
      ],
      shelves: [],
    });
    renderApp('/home');
    fireEvent.click(await screen.findByRole('button', { name: /merge and sync/i }));
    await waitFor(() => {
      expect(useBookStore.getState().books.map((book) => book.title)).toEqual(['Local only', 'From cloud']);
    });
    expect(mergeSync).toHaveBeenCalledWith('user-1', expect.any(Array), expect.any(Array), expect.any(Function));
  });

  it('pulls the account when first sign-in has no local books', async () => {
    mergeSync.mockResolvedValueOnce({
      books: [makeBook({ title: 'From cloud' })],
      shelves: [],
    });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    renderApp('/home');
    await waitFor(() => {
      expect(useBookStore.getState().books[0]?.title).toBe('From cloud');
    });
    expect(screen.queryByRole('dialog', { name: /add this device/i })).not.toBeInTheDocument();
  });

  it('runs an initial cloud sync when a user is present', async () => {
    mergeSync.mockResolvedValueOnce({
      books: [makeBook({ title: 'From cloud' })],
      shelves: [{ id: 's1', name: 'Fiction', color: '#6366f1' }],
    });
    useAuthStore.setState({ user: fakeUser as never });
    renderApp('/home');
    await waitFor(() => {
      expect(useBookStore.getState().books[0]?.title).toBe('From cloud');
    });
    expect(useBookStore.getState().shelves).toHaveLength(1);
  });

  it('flushes pending changes from the header sync pill', async () => {
    isSupabaseConfigured.mockReturnValue(true);
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 2, lastSyncedAt: null, flushing: false });
    mergeSync.mockResolvedValue({
      books: [makeBook()],
      shelves: [],
    });
    renderApp('/home');
    const pill = await screen.findByRole('button', { name: /Sync 2 pending changes/ });
    fireEvent.click(pill);
    await waitFor(() => {
      expect(mergeSync).toHaveBeenCalled();
    });
  });

  it('disables the sync pill while offline', async () => {
    isSupabaseConfigured.mockReturnValue(true);
    onlineState.online = false;
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 1, flushing: false });
    renderApp('/home');
    const pill = await screen.findByRole('button', { name: /Sync one pending change/ });
    expect(pill).toBeDisabled();
    expect(pill).toHaveTextContent('Offline');
  });

  it('migrates a legacy theme preference out of localStorage', async () => {
    localStorage.setItem('spine-scanner-theme', 'light');
    renderApp('/home');
    await waitFor(() => {
      expect(useProfileStore.getState().preferences.theme).toBe('light');
    });
    expect(localStorage.getItem('spine-scanner-theme')).toBeNull();
  });

  it('marks onboarding complete when the library already has books', async () => {
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: false } });
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    renderApp('/home');
    await waitFor(() => {
      expect(useProfileStore.getState().preferences.onboardingCompleted).toBe(true);
    });
  });

  it('lets new readers open the guide on demand and complete it', async () => {
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: false } });
    renderApp('/');
    await screen.findByRole('heading', { name: 'Scan books' });
    expect(screen.queryByRole('dialog', { name: /welcome tour/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'How to scan' }));
    expect(await screen.findByRole('dialog', { name: /welcome tour/i })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /skip tour/i })[0]);
    await waitFor(() => {
      expect(useProfileStore.getState().preferences.onboardingCompleted).toBe(true);
    });
  });

  it('shows the password-recovery overlay and can dismiss it', async () => {
    useAuthStore.setState({ recoveryMode: true });
    renderApp('/home');
    expect(await screen.findByTestId('mock-password-reset')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'finish-recovery' }));
    await waitFor(() => {
      expect(useAuthStore.getState().recoveryMode).toBe(false);
    });
  });

  it('announces bottom-nav profile clicks and preloads on hover', async () => {
    renderApp('/home');
    const library = screen.getByTestId(uiContracts.navTabTestId('library'));
    const profile = screen.getByTestId(uiContracts.navTabTestId('profile'));
    fireEvent.mouseEnter(library);
    fireEvent.focus(profile);
    await clickAndSettle(profile);
    expect(screen.getByTestId('mock-profile')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Quick links' })).not.toBeInTheDocument();
  });

  it('preloads routes from bottom-nav hover and focus', async () => {
    renderApp('/home');
    const home = screen.getByTestId(uiContracts.navTabTestId('home'));
    const scan = screen.getByTestId(uiContracts.navTabTestId('scan'));
    const library = screen.getByTestId(uiContracts.navTabTestId('library'));
    const profile = screen.getByTestId(uiContracts.navTabTestId('profile'));
    fireEvent.mouseEnter(home);
    fireEvent.mouseEnter(scan);
    fireEvent.mouseEnter(library);
    fireEvent.mouseEnter(profile);
    fireEvent.focus(home);
    fireEvent.focus(scan);
    fireEvent.focus(library);
    fireEvent.focus(profile);
    fireEvent.click(scan);
    fireEvent.click(await screen.findByRole('link', { name: /Scan barcode/ }));
    expect(await screen.findByTestId('mock-scanner')).toHaveAttribute('data-mode', 'barcode');
  });

  it('loads preferences from the cloud and marks dirty after a local change', async () => {
    mergeSync.mockResolvedValue({ books: [makeBook()], shelves: [] });
    const loadFromCloud = vi.fn().mockResolvedValue(undefined);
    useProfileStore.setState({ loadFromCloud });
    useAuthStore.setState({ user: fakeUser as never });
    renderApp('/home');
    await waitFor(() => {
      expect(loadFromCloud).toHaveBeenCalledWith('user-1');
    });
    await waitFor(() => {
      expect(useBookStore.getState().books[0]?.title).toBe('1984');
    });
    useBookStore.getState().addBook(makeBook({ id: 'book-2', isbn: '9780544003415', title: 'New' }));
    await waitFor(() => {
      expect(useSyncQueue.getState().pendingChanges).toBeGreaterThan(0);
    });
  });

  it('sets document title for public and app routes', async () => {
    renderApp('/about');
    await waitFor(() => {
      expect(document.title).toMatch(/About SpineScanner/);
    });
  });

  it('shows scan options for an empty library and offline sync copy', async () => {
    onlineState.online = false;
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 1, lastSyncedAt: null });
    renderApp('/');
    expect(await screen.findByText('Offline')).toBeInTheDocument();
    expect(screen.getByText('1 change to sync')).toBeInTheDocument();
    expect(screen.getByText('Books you add will appear here.')).toBeInTheDocument();
  });

  it('shows plural pending-change copy on the scan screen', async () => {
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 4, lastSyncedAt: null });
    renderApp('/');
    expect(await screen.findByText('4 changes to sync')).toBeInTheDocument();
  });

  it('shows last-synced copy on the scan screen when everything is clean', async () => {
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 0, lastSyncedAt: new Date().toISOString() });
    renderApp('/');
    expect(await screen.findByText(/Synced /)).toBeInTheDocument();
  });

  it('tells a guest the library is saved on this device', async () => {
    useSyncQueue.setState({ pendingChanges: 0, lastSyncedAt: null });
    renderApp('/');
    expect(await screen.findByText('Saved on this device')).toBeInTheDocument();
    expect(screen.queryByText('Everything is up to date.')).not.toBeInTheDocument();
    expect(screen.queryByText('Sync status')).not.toBeInTheDocument();
  });

  it('keeps the scanner clear of library marketing once a book is saved', async () => {
    useBookStore.setState({
      books: [makeBook({ status: 'reading', title: 'Dune', author: 'Frank Herbert' })],
      shelves: [],
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    expect(screen.queryByText('Dune')).not.toBeInTheDocument();
    expect(screen.queryByText(/Three easy ways to capture a book/)).not.toBeInTheDocument();
  });

  it('syncs a newly added book when signed in and online', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    useAuthStore.setState({ user: fakeUser as never });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    await waitFor(() => {
      expect(pushBooks).toHaveBeenCalledWith('user-1', [expect.objectContaining({ title: 'The Great Gatsby' })]);
    });
  });

  it('drops deleted IDs and uploads current rows from a delayed scan batch', async () => {
    useAuthStore.setState({ user: fakeUser as never });
    mergeSync.mockResolvedValue({ books: [], shelves: [] });
    let finishUpload!: (value: boolean) => void;
    pushBooks.mockReturnValueOnce(new Promise<boolean>((resolve) => { finishUpload = resolve; }));
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    await waitFor(() => expect(useSyncQueue.getState().flushing).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: 'capture-photo' }));
    await waitFor(() => expect(pushBooks).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'import-shelf' }));
    const deleted = useBookStore.getState().books.find((book) => book.title === 'Shelf Title')!;
    const edited = useBookStore.getState().books.find((book) => book.title === 'Second Shelf')!;
    act(() => {
      useBookStore.getState().removeBook(deleted.id);
      useBookStore.getState().updateBookNotes(edited.id, 'Latest scan notes');
    });

    // A full merge must wait for earlier targeted writes to finish; its
    // snapshot must exclude the removed copy and include the latest edit.
    mergeSync.mockImplementation(async (_userId, books, shelves) => ({ books, shelves }));
    let refresh!: ReturnType<typeof requestLibraryCloudRefresh>;
    act(() => { refresh = requestLibraryCloudRefresh(); });
    const mergesBeforeUploadFinished = mergeSync.mock.calls.length;
    await act(async () => {
      finishUpload(true);
      expect(await refresh).toEqual({ ok: true });
    });
    await waitFor(() => expect(pushBooks).toHaveBeenCalledTimes(2));
    expect(pushBooks.mock.calls[1]).toEqual(['user-1', [
      expect.objectContaining({ id: edited.id, notes: 'Latest scan notes' }),
    ]]);
    expect(mergesBeforeUploadFinished).toBe(1);
    expect(mergeSync.mock.calls[1][1]).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: edited.id, notes: 'Latest scan notes' }),
    ]));
    expect(mergeSync.mock.calls[1][1]).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: deleted.id }),
    ]));
    expect(useBookStore.getState().books.some((book) => book.id === deleted.id)).toBe(false);
  });

  it('waits for a merge to apply before uploading a scan added during it', async () => {
    useAuthStore.setState({ user: fakeUser as never });
    mergeSync.mockResolvedValueOnce({ books: [], shelves: [] });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    await waitFor(() => expect(useSyncQueue.getState().flushing).toBe(false));

    let finishMerge!: (value: unknown) => void;
    mergeSync.mockReturnValueOnce(new Promise((resolve) => { finishMerge = resolve; }));
    let refresh!: ReturnType<typeof requestLibraryCloudRefresh>;
    act(() => { refresh = requestLibraryCloudRefresh(); });
    fireEvent.click(screen.getByRole('button', { name: 'import-shelf' }));
    const deleted = useBookStore.getState().books.find((book) => book.title === 'Shelf Title')!;
    const edited = useBookStore.getState().books.find((book) => book.title === 'Second Shelf')!;
    act(() => {
      useBookStore.getState().removeBook(deleted.id);
      useBookStore.getState().updateBookNotes(edited.id, 'Edited during merge');
      // A successful merge can already have acknowledged the deletion.
      useSyncQueue.getState().clearConfirmedDeletes('user-1', [deleted.id], []);
    });
    expect(pushBooks).not.toHaveBeenCalled();
    await act(async () => {
      finishMerge({ books: [], shelves: [] });
      expect(await refresh).toEqual({ ok: false, reason: 'pending' });
    });
    await waitFor(() => expect(pushBooks).toHaveBeenCalledTimes(1));
    expect(pushBooks).toHaveBeenCalledWith('user-1', [
      expect.objectContaining({ id: edited.id, notes: 'Edited during merge' }),
    ]);
    expect(useBookStore.getState().books.some((book) => book.id === deleted.id)).toBe(false);
    expect(useSyncQueue.getState().pendingChanges).toBeGreaterThan(0);
  });

  it('warns when pushBooks fails after a normal add', async () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, batchModeDefault: true },
    });
    useAuthStore.setState({ user: fakeUser as never });
    pushBooks.mockRejectedValueOnce(new Error('nope'));
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    expect(await screen.findByText('Cloud sync failed. Changes saved locally.')).toBeInTheDocument();
  });

  it('renders a custom ErrorBoundary fallback when a child throws', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onError = vi.fn();
    const Boom = () => {
      throw new Error('render boom');
    };
    render(
      <ErrorBoundary fallback={<div>custom fallback</div>} onError={onError}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText('custom fallback')).toBeInTheDocument();
    expect(onError).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('shows the default ErrorBoundary UI and retries a non-chunk error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let shouldThrow = true;
    const Flaky = () => {
      if (shouldThrow) throw new Error('transient');
      return <div>recovered</div>;
    };
    render(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('recovered')).toBeInTheDocument();
    spy.mockRestore();
  });

  it('clears a library deep link after the opened book is dismissed', async () => {
    renderApp('/library?isbn=9780141036144&series=Discworld');
    expect(await screen.findByText('open-isbn:9780141036144')).toBeInTheDocument();
    expect(screen.getByText('series:Discworld')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'finish-open' }));
    expect(screen.getByText('open-isbn:')).toBeInTheDocument();
    expect(screen.getByText('series:Discworld')).toBeInTheDocument();
  });

  it('opens a library copy by id and clears that deep link', async () => {
    renderApp('/library?id=copy-b&series=Discworld');
    expect(await screen.findByText('open-id:copy-b')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'finish-open' }));
    expect(screen.getByText('open-id:')).toBeInTheDocument();
    expect(screen.getByText('series:Discworld')).toBeInTheDocument();
  });

  it('keeps a saved cloud-link choice from merging on sign-in', async () => {
    localStorage.setItem('spine-scanner.cloud-link', JSON.stringify({ 'user-1': 'later' }));
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    renderApp('/home');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(mergeSync).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: /add this device/i })).not.toBeInTheDocument();
  });

  it('shows a merge error when the account cannot be reached', async () => {
    useBookStore.setState({ books: [makeBook({ title: 'Local only' })], shelves: [] });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    mergeSync.mockResolvedValue(null);
    renderApp('/home');
    fireEvent.click(await screen.findByRole('button', { name: /merge and sync/i }));
    expect(await screen.findByText(/Could not reach your account/)).toBeInTheDocument();
    expect(useBookStore.getState().books[0]?.title).toBe('Local only');
  });

  it('retains cloud-only books and reports incomplete when a shelf write fails after a merge', async () => {
    useBookStore.setState({ books: [makeBook({ id: 'local', title: 'Local book' })], shelves: [] });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    useSyncQueue.setState({ pendingChanges: 1 });
    mergeSync.mockResolvedValue({ books: [makeBook({ id: 'local' }), makeBook({ id: 'cloud', title: 'Cloud copy' })], shelves: [], incomplete: true });
    renderApp('/home');
    fireEvent.click(await screen.findByRole('button', { name: /merge and sync/i }));
    expect(await screen.findByText(/some account updates may have succeeded/i)).toBeInTheDocument();
    expect(useBookStore.getState().books.map((book) => book.id).sort()).toEqual(['cloud', 'local']);
    expect(useSyncQueue.getState().lastSyncFailedAt).not.toBeNull();
    expect(useSyncQueue.getState().pendingChanges).toBeGreaterThan(0);
    expect(useSyncQueue.getState().lastSyncedAt).toBeNull();
  });

  it('does not report a concurrent edit as an incomplete cloud merge', async () => {
    useBookStore.setState({ books: [makeBook({ id: 'local', title: 'Local only' })], shelves: [] });
    useAuthStore.setState({ user: fakeUser as never, pendingCloudLink: true });
    let finish!: (value: unknown) => void;
    mergeSync.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderApp('/home');
    fireEvent.click(await screen.findByRole('button', { name: /merge and sync/i }));
    act(() => useBookStore.getState().updateBookNotes('local', 'edited during merge'));
    await act(async () => {
      finish({
        books: [
          makeBook({ id: 'local', title: 'Local only' }),
          makeBook({ id: 'cloud', title: 'Cloud copy', isbn: '9780441172719' }),
        ],
        shelves: [],
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /add this device/i })).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/some account updates may have succeeded/i)).not.toBeInTheDocument();
    expect(useBookStore.getState().books.find((book) => book.id === 'local')?.notes).toBe('edited during merge');
    expect(useBookStore.getState().books.map((book) => book.id).sort()).toEqual(['cloud', 'local']);
  });

  it('imports connector books on focus only once, without pushing or marking pending changes synced', async () => {
    const local = makeBook({ id: 'local', notes: 'Local notes' });
    const imported = makeBook({ id: `chatgpt-${'a'.repeat(64)}`, title: 'Photo Import', isbn: '9780441172719', hideFromShare: true });
    useAuthStore.setState({ user: fakeUser as never });
    useBookStore.setState({ books: [local], ownerId: 'user-1' });
    localStorage.setItem('spine-scanner.cloud-link', JSON.stringify({ 'user-1': 'merged' }));
    mergeSync.mockResolvedValue({ books: [local], shelves: [] });
    renderApp('/home');
    await waitFor(() => expect(useSyncQueue.getState().flushing).toBe(false));
    await act(async () => { useBookStore.getState().updateBookNotes('local', 'Edited locally'); });
    await waitFor(() => expect(useSyncQueue.getState().pendingChanges).toBeGreaterThan(0));
    const pending = useSyncQueue.getState().pendingChanges;
    const lastSynced = useSyncQueue.getState().lastSyncedAt;
    pullBooks.mockResolvedValue([imported, imported, makeBook({ id: 'local', notes: 'Stale remote' }), makeBook({ id: 'unrelated' })]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(useBookStore.getState().books.map((book) => book.id)).toEqual([imported.id, 'local']));
    expect(useBookStore.getState().books.find((book) => book.id === 'local')?.notes).toBe('Edited locally');
    expect(useBookStore.getState().books[0].hideFromShare).toBe(true);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(useBookStore.getState().books).toHaveLength(2);
    expect(useSyncQueue.getState().pendingChanges).toBe(pending);
    expect(useSyncQueue.getState().lastSyncedAt).toBe(lastSynced);
    expect(pushBooks).not.toHaveBeenCalled();
  });

  it('never resurrects a connector import deleted while a foreground pull is outstanding', async () => {
    const removed = makeBook({ id: `chatgpt-${'b'.repeat(64)}`, hideFromShare: true });
    useAuthStore.setState({ user: fakeUser as never });
    useBookStore.setState({ books: [removed], ownerId: 'user-1' });
    localStorage.setItem('spine-scanner.cloud-link', JSON.stringify({ 'user-1': 'merged' }));
    mergeSync.mockResolvedValue({ books: [removed], shelves: [] });
    renderApp('/home');
    await waitFor(() => expect(useSyncQueue.getState().flushing).toBe(false));
    let finish!: (value: BookEntry[]) => void;
    pullBooks.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(pullBooks).toHaveBeenCalled());
    act(() => useBookStore.getState().removeBook(removed.id));
    await act(async () => { finish([removed]); });
    expect(useBookStore.getState().books).toEqual([]);
    expect(useSyncQueue.getState().pendingBookDeletes).toContain(removed.id);
    pullBooks.mockResolvedValue([removed]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(useBookStore.getState().books).toEqual([]);
  });

  it('ignores a connector pull completed after switching accounts', async () => {
    const imported = makeBook({ id: `chatgpt-${'c'.repeat(64)}`, hideFromShare: true });
    useAuthStore.setState({ user: fakeUser as never });
    useBookStore.setState({ books: [], ownerId: 'user-1' });
    localStorage.setItem('spine-scanner.cloud-link', JSON.stringify({ 'user-1': 'merged' }));
    mergeSync.mockResolvedValue({ books: [], shelves: [] });
    renderApp('/home');
    await waitFor(() => expect(useSyncQueue.getState().flushing).toBe(false));
    let finish!: (value: BookEntry[]) => void;
    pullBooks.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(pullBooks).toHaveBeenCalled());
    act(() => useAuthStore.setState({ user: { ...fakeUser, id: 'user-2' } as never }));
    await waitFor(() => expect(useBookStore.getState().ownerId).toBe('user-2'));
    await act(async () => { finish([imported]); });
    expect(useBookStore.getState().books).toEqual([]);
    expect(useBookStore.getState().librariesByAccount['user-1']?.books ?? []).toEqual([]);
  });

  it('does not upload a scan before the reader accepts linking this device', async () => {
    localStorage.setItem('spine-scanner.cloud-link', JSON.stringify({ 'user-1': 'later' }));
    useAuthStore.setState({ user: fakeUser as never });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'capture-photo' }));
    await waitFor(() => expect(useBookStore.getState().books).toHaveLength(1));
    expect(pushBooks).not.toHaveBeenCalled();
  });

  it('parks the previous account and ignores a late sync response after switching accounts', async () => {
    const first = makeBook({ id: 'a', title: 'Account A' });
    useAuthStore.setState({ user: fakeUser as never });
    useBookStore.setState({ books: [first], ownerId: 'user-1' });
    let finish!: (value: unknown) => void;
    mergeSync.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce({ books: [makeBook({ id: 'b', title: 'Account B' })], shelves: [] });
    renderApp('/home');
    await waitFor(() => expect(mergeSync).toHaveBeenCalledTimes(1));
    act(() => useAuthStore.setState({ user: { ...fakeUser, id: 'user-2' } as never }));
    await waitFor(() => expect(useBookStore.getState().books.map((book) => book.id)).toEqual(['b']));
    await act(async () => { finish({ books: [makeBook({ id: 'late-a' })], shelves: [] }); });
    expect(useBookStore.getState().books.map((book) => book.id)).toEqual(['b']);
    expect(useBookStore.getState().librariesByAccount['user-1']?.books.map((book) => book.id)).toEqual(['a']);
    expect(mergeSync.mock.calls[1][1]).toEqual([]);
  });

  it('toasts when a manual sync flush fails', async () => {
    isSupabaseConfigured.mockReturnValue(true);
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 2, flushing: false });
    mergeSync.mockResolvedValueOnce(null);
    mergeSync.mockRejectedValueOnce(new Error('nope'));
    renderApp('/home');
    const pill = await screen.findByRole('button', { name: /Sync 2 pending changes/ });
    fireEvent.click(pill);
    expect(await screen.findByText('Sync failed. Will retry when online.')).toBeInTheDocument();
  });

  it('flushes pending edits after the browser reconnects', async () => {
    onlineState.justReconnected = true;
    onlineState.clearReconnected.mockImplementation(() => {
      onlineState.justReconnected = false;
    });
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 1, flushing: false });
    mergeSync.mockResolvedValueOnce(null).mockResolvedValue({ books: [makeBook({ title: 'From cloud' })], shelves: [] });
    renderApp('/home');
    expect(await screen.findByText('Back online – changes synced')).toBeInTheDocument();
    expect(onlineState.clearReconnected).toHaveBeenCalled();
  });

  it('does not report reconnect success while a concurrent edit remains pending', async () => {
    onlineState.justReconnected = true;
    onlineState.clearReconnected.mockImplementation(() => {
      onlineState.justReconnected = false;
    });
    const original = makeBook({ id: 'reconnect-book', notes: '' });
    useBookStore.setState({ books: [original], ownerId: 'user-1' });
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 1 });
    let finish!: (value: unknown) => void;
    mergeSync.mockResolvedValueOnce(null).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderApp('/home');
    await waitFor(() => expect(mergeSync).toHaveBeenCalledTimes(2));
    const failureBefore = useSyncQueue.getState().lastSyncFailedAt;
    act(() => useBookStore.getState().updateBookNotes(original.id, 'Edited on reconnect'));
    await act(async () => { finish({ books: [original], shelves: [] }); });
    await waitFor(() => expect(useSyncQueue.getState().flushing).toBe(false));

    expect(screen.queryByText('Back online – changes synced')).not.toBeInTheDocument();
    expect(screen.queryByText(/Sync incomplete/)).not.toBeInTheDocument();
    expect(useBookStore.getState().books[0].notes).toBe('Edited on reconnect');
    expect(useSyncQueue.getState().pendingChanges).toBeGreaterThan(0);
    expect(useSyncQueue.getState().lastSyncFailedAt).toBe(failureBefore);
    expect(useSyncQueue.getState().lastSyncedAt).toBeNull();

    mergeSync.mockImplementation(async (_userId, books, shelves) => ({ books, shelves }));
    await act(async () => {
      expect(await requestLibraryCloudRefresh()).toEqual({ ok: true });
    });
    expect(useSyncQueue.getState().pendingChanges).toBe(0);
    expect(useSyncQueue.getState().lastSyncedAt).not.toBeNull();
  });

  it('does not flush a reconnect while the reader chose to link later', async () => {
    localStorage.setItem('spine-scanner.cloud-link', JSON.stringify({ 'user-1': 'later' }));
    onlineState.justReconnected = true;
    onlineState.clearReconnected.mockImplementation(() => {
      onlineState.justReconnected = false;
    });
    useAuthStore.setState({ user: fakeUser as never });
    useSyncQueue.setState({ pendingChanges: 2, flushing: false });
    renderApp('/home');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(mergeSync).not.toHaveBeenCalled();
    expect(screen.queryByText('Back online – changes synced')).not.toBeInTheDocument();
  });

  it('marks shelves dirty without treating it as a library edit', async () => {
    mergeSync.mockResolvedValue(null);
    useAuthStore.setState({ user: fakeUser as never });
    renderApp('/home');
    await waitFor(() => expect(mergeSync).toHaveBeenCalled());
    act(() => {
      useBookStore.setState({
        shelves: [{ id: 's1', name: 'Fiction', color: '#6366f1' }],
      });
    });
    await waitFor(() => {
      expect(useSyncQueue.getState().pendingMutations.some((entry) => entry.label.includes('Shelves'))).toBe(true);
    });
  });

  it('imports accepted shelf rows and skips an empty selection', async () => {
    useAuthStore.setState({ user: fakeUser as never });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'import-shelf-empty' }));
    expect(await screen.findByText('Select at least one book to add.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'import-shelf' }));
    await waitFor(() => {
      expect(useBookStore.getState().books.map((book) => book.title).sort()).toEqual(['Second Shelf', 'Shelf Title']);
    });
    expect(pushBooks).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'import-shelf' }));
    expect(await screen.findByText('Those books are already in your library.')).toBeInTheDocument();
  });

  it('tags live-look and shelf-photo batches with the active shelf location', async () => {
    useScanShelfTagStore.getState().setLocation({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    lookupByIsbn.mockResolvedValue({
      isbn: '9780544003415',
      title: 'Live Look Book',
      authors: ['Live Author'],
      pageCount: 120,
      thumbnail: '',
      source: 'open_library',
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    expect(screen.getByRole('button', { name: 'Study · Oak · Shelf 2' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'live-auto-add' }));
    await waitFor(() => {
      expect(useBookStore.getState().books.find((book) => book.title === 'Live Look Book')).toMatchObject({
        locationRoom: 'Study',
        locationCase: 'Oak',
        locationShelf: '2',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'import-shelf' }));
    await waitFor(() => {
      expect(useBookStore.getState().books.find((book) => book.title === 'Shelf Title')).toMatchObject({
        locationRoom: 'Study',
        locationCase: 'Oak',
        locationShelf: '2',
      });
    });
    expect(useBookStore.getState().books.find((book) => book.title === 'Second Shelf')).toMatchObject({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    expect(useScanShelfTagStore.getState().lastBatchIds.length).toBeGreaterThan(0);
  });

  it('clears the remembered scan batch after leaving the scanner', async () => {
    useScanShelfTagStore.getState().rememberBatch(['book-1'], 'replace');
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'view-library' }));
    expect(await screen.findByTestId('mock-library')).toBeInTheDocument();
    expect(useScanShelfTagStore.getState().lastBatchIds).toEqual([]);
  });

  it('opens the library from the scanner and prefills a near-miss ISBN', async () => {
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'need-manual' }));
    expect(screen.getByRole('textbox', { name: 'Enter ISBN manually' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'edit-isbn' }));
    expect(screen.getByRole('textbox', { name: 'Enter ISBN manually' })).toHaveValue('9780141036144');
    fireEvent.click(screen.getByRole('button', { name: 'view-library' }));
    expect(await screen.findByTestId('mock-library')).toBeInTheDocument();
    expect(screen.getByText('open-isbn:')).toBeInTheDocument();
  });

  it('skips the duplicate warning when the preference is off', async () => {
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true, warnOnDuplicateIsbn: false, batchModeDefault: true },
    });
    renderApp('/scan');
    await screen.findByTestId('mock-scanner');
    fireEvent.click(screen.getByRole('button', { name: 'scan-valid' }));
    await waitFor(() => {
      expect(useBookStore.getState().books.length).toBeGreaterThan(1);
    });
  });
});
