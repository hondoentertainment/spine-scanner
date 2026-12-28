import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ProfileSettings from '../ProfileSettings';
import { ToastProvider } from '../Toast';
import { useBookStore } from '../../store/useBookStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useProfileStore } from '../../store/useProfileStore';
import { useSyncQueue } from '../../store/useSyncQueue';
import { useAnalyticsStore } from '../../store/useAnalyticsStore';
import { DEFAULT_PREFERENCES } from '../../types';
import { readBackupReminder } from '../../utils/backupReminder';
import type { BookEntry } from '../../types';

const supabaseConfig = vi.hoisted(() => ({ configured: false }));
const deleteOwnAccount = vi.hoisted(() => vi.fn());

vi.mock('../../lib/supabase.ts', () => ({
  supabase: null,
  isSupabaseConfigured: () => supabaseConfig.configured,
}));

vi.mock('../../lib/deleteOwnAccount.ts', () => ({
  deleteOwnAccount: (...args: unknown[]) => deleteOwnAccount(...args),
}));

const navigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

vi.mock('../../hooks/useFocusTrap', () => ({
  useFocusTrap: () => ({ current: null }),
}));

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'b1',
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

function renderProfile(props: { onClose?: () => void; onGuide?: () => void; inline?: boolean } = { inline: true }) {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <ProfileSettings onGuide={vi.fn()} {...props} />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('ProfileSettings', () => {
  const objectUrl = 'blob:profile';
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    navigate.mockReset();
    supabaseConfig.configured = false;
    deleteOwnAccount.mockReset();
    deleteOwnAccount.mockResolvedValue({ ok: true });
    localStorage.clear();
    useBookStore.setState({ books: [], shelves: [] });
    useAuthStore.setState({
      user: null,
      profile: null,
      loading: false,
      recoveryMode: false,
    });
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true } });
    useSyncQueue.setState({
      pendingChanges: 0,
      lastSyncedAt: null,
      lastSyncFailedAt: null,
      flushing: false,
      lastGoodSnapshot: null,
      lastGoodSnapshotAt: null,
      hadConflictLastSync: false,
      lastConflictBookIds: [],
      bookConflicts: [],
      syncHistory: [],
      pendingMutations: [],
    });
    useAnalyticsStore.setState({ events: [] });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue(objectUrl);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    clickSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('pages a long reading history instead of rendering every book', () => {
    const books = Array.from({ length: 25 }, (_, index) => makeBook({
      id: `history-${index}`,
      title: `History ${index}`,
      isbn: `978000000${String(index).padStart(4, '0')}`,
      status: 'read',
      dateAdded: new Date(Date.UTC(2020, 0, 1) + index * 86_400_000).toISOString(),
      finishedAt: new Date(Date.UTC(2024, 0, 1) + index * 86_400_000).toISOString(),
    }));
    useBookStore.setState({ books, shelves: [] });
    renderProfile();

    const list = screen.getByRole('list', { name: 'Reading history' });
    expect(list.querySelectorAll('li')).toHaveLength(20);
    expect(screen.getAllByText('History 24').length).toBeGreaterThan(0);
    expect(screen.queryByText('History 0')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show more reading activity' }));
    expect(list.querySelectorAll('li')).toHaveLength(25);
    expect(screen.getByText('History 0')).toBeInTheDocument();
  });

  it('renders the local profile hero and empty recent activity', () => {
    renderProfile();
    expect(screen.getByRole('heading', { name: /Profile & Settings/ })).toBeInTheDocument();
    expect(screen.getByText('Local reader')).toBeInTheDocument();
    expect(screen.getByText('Saved locally on this device')).toBeInTheDocument();
    expect(screen.getByText(/Scan a few books to build your profile/)).toBeInTheDocument();
    expect(screen.getByText(/Cloud sign-in isn't set up for this install/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it('offers Continue with Google when cloud sign-in is configured', () => {
    supabaseConfig.configured = true;
    renderProfile();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Use email instead' })).toBeInTheDocument();
    expect(screen.queryByText(/isn't set up for this install/)).not.toBeInTheDocument();
  });

  it('signs out from the profile account controls', () => {
    const signOut = vi.fn();
    useAuthStore.setState({
      user: { id: 'u1', email: 'reader@example.com', user_metadata: { full_name: 'Reader' } } as never,
      profile: null,
      signOut,
    });
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it('uses profile, avatar, and joined date when a user is signed in', () => {
    useAuthStore.setState({
      user: {
        id: 'u1',
        email: 'reader@example.com',
        // Use a mid-month instant for the local-format date assertion.
        created_at: '2024-03-15T12:00:00.000Z',
        user_metadata: { full_name: 'Fallback Name', avatar_url: 'https://example.com/a.png' },
      } as never,
      profile: { username: 'hondo', displayName: 'Hondo', avatarUrl: 'https://example.com/me.png' },
    });
    useBookStore.setState({
      books: [
        makeBook({ id: 'r1', status: 'read', coverImg: 'https://covers.example/1.jpg' }),
        makeBook({ id: 'r2', status: 'reading', title: 'Dune', isbn: '9780441172719' }),
        makeBook({ id: 'r3', status: 'dnf', title: 'Skipped', isbn: '9780000000001' }),
      ],
      shelves: [{ id: 's1', name: 'Fiction', color: '#6366f1' }],
    });
    renderProfile();
    expect(screen.getByText('hondo')).toBeInTheDocument();
    expect(screen.getByText('reader@example.com')).toBeInTheDocument();
    expect(screen.getByText(/Since March 2024/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    expect(document.querySelector('img')?.getAttribute('src')).toBe('https://example.com/me.png');
  });

  it('falls back to user metadata display name when the profile is empty', () => {
    useAuthStore.setState({
      user: { id: 'u1', email: 'a@b.com', user_metadata: { full_name: 'Meta Name' } } as never,
      profile: null,
    });
    renderProfile();
    expect(screen.getByText('Meta Name')).toBeInTheDocument();
  });

  it('opens the changelog modal', async () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /What's new/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('opens live shelf and single-book scanning directly from scanner preferences', () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Live shelf' }));
    expect(navigate).toHaveBeenLastCalledWith('/scan?mode=shelf', { state: { returnOnShelfExit: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Single book' }));
    expect(navigate).toHaveBeenLastCalledWith('/scan');
  });

  it('replays the guide on demand without resetting onboarding progress', () => {
    const onGuide = vi.fn();
    renderProfile({ inline: true, onGuide });
    expect(onGuide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Replay first-run tour/ }));
    expect(onGuide).toHaveBeenCalledOnce();
    expect(useProfileStore.getState().preferences.onboardingCompleted).toBe(true);
  });

  it('updates theme, sort, view, status, and shortcut toggles', () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Light/ }));
    expect(useProfileStore.getState().preferences.theme).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: 'Title' }));
    expect(useProfileStore.getState().preferences.librarySortBy).toBe('title');
    fireEvent.click(screen.getByRole('button', { name: /Z to A/ }));
    expect(useProfileStore.getState().preferences.librarySortAsc).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /List/ }));
    expect(useProfileStore.getState().preferences.libraryViewMode).toBe('list');
    fireEvent.click(screen.getByRole('button', { name: 'Reading' }));
    expect(useProfileStore.getState().preferences.libraryStatusFilter).toBe('reading');
    fireEvent.click(screen.getByRole('button', { name: /Start in batch mode/ }));
    expect(useProfileStore.getState().preferences.batchModeDefault).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Warn on duplicate ISBN/ }));
    expect(useProfileStore.getState().preferences.warnOnDuplicateIsbn).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Show stats by default/ }));
    expect(useProfileStore.getState().preferences.showStatsDefault).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Show shelves by default/ }));
    expect(useProfileStore.getState().preferences.showShelvesDefault).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Anonymous usage analytics/ }));
    expect(useProfileStore.getState().preferences.analyticsOptIn).toBe(true);
  });

  it('updates reading goals including the empty and invalid paths', () => {
    renderProfile();
    fireEvent.change(screen.getByLabelText(/Books finished/), { target: { value: '12' } });
    expect(useProfileStore.getState().preferences.readingGoalBooksPerYear).toBe(12);
    fireEvent.change(screen.getByLabelText(/Books finished/), { target: { value: '' } });
    expect(useProfileStore.getState().preferences.readingGoalBooksPerYear).toBeNull();
    fireEvent.change(screen.getByLabelText(/Pages finished/), { target: { value: '0' } });
    expect(useProfileStore.getState().preferences.readingGoalPagesPerYear).toBe(0);
    fireEvent.change(screen.getByLabelText(/Pages finished/), { target: { value: '4000' } });
    expect(useProfileStore.getState().preferences.readingGoalPagesPerYear).toBe(4000);
  });

  it('shows Never / Just now / minutes-ago / date sync labels', () => {
    useAuthStore.setState({ user: { id: 'u1', email: 'a@b.com' } as never });
    useSyncQueue.setState({ lastSyncedAt: null, pendingChanges: 0 });
    const { unmount } = renderProfile();
    expect(screen.getByText('Never')).toBeInTheDocument();
    unmount();

    useSyncQueue.setState({ lastSyncedAt: new Date().toISOString(), pendingChanges: 1 });
    const second = renderProfile();
    expect(screen.getByText('Just now')).toBeInTheDocument();
    expect(screen.getByText('1 change pending')).toBeInTheDocument();
    second.unmount();

    useSyncQueue.setState({
      lastSyncedAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      pendingChanges: 3,
    });
    const third = renderProfile();
    expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    expect(screen.getByText('3 changes pending')).toBeInTheDocument();
    third.unmount();

    useSyncQueue.setState({
      lastSyncedAt: new Date('2024-01-15T00:00:00.000Z').toISOString(),
      pendingChanges: 0,
      flushing: true,
    });
    renderProfile();
    expect(screen.getByText('Syncing…')).toBeInTheDocument();
  });

  it('shows a sync-failure warning and conflict list with extras', async () => {
    const books = [
      ...Array.from({ length: 21 }, (_, i) =>
        makeBook({ id: `c${i}`, title: `Conflict ${i}`, isbn: `97800000000${String(i).padStart(2, '0')}` }),
      ),
    ];
    useBookStore.setState({ books, shelves: [] });
    useAuthStore.setState({ user: { id: 'u1', email: 'a@b.com' } as never });
    useSyncQueue.setState({
      lastSyncFailedAt: Date.now(),
      hadConflictLastSync: true,
      lastConflictBookIds: books.map((b) => b.id),
    });
    renderProfile();
    expect(screen.getByText(/Sync failed — check your connection/)).toBeInTheDocument();
    expect(screen.getByText(/conflicting edits on another device for 21 books/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Which books?'));
    expect(screen.getByText(/\+ 1 more/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]);
    expect(navigate).toHaveBeenCalledWith(`/library?isbn=${encodeURIComponent(books[0].isbn)}`);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(useSyncQueue.getState().hadConflictLastSync).toBe(false);
  });

  it('keeps the other device copy when that conflict choice is selected', () => {
    const local = makeBook({ id: 'only', title: 'Local title', notes: 'mine' });
    const remote = makeBook({ id: 'only', title: 'Remote title', notes: 'theirs' });
    useBookStore.setState({ books: [local], shelves: [] });
    useAuthStore.setState({ user: { id: 'u1' } as never });
    useSyncQueue.setState({
      hadConflictLastSync: true,
      lastConflictBookIds: ['only'],
      bookConflicts: [{ bookId: 'only', local, remote }],
      syncHistory: [{ id: 'h1', at: '2026-10-08T12:00:00.000Z', outcome: 'synced', pendingChanges: 1, conflictCount: 1 }],
      pendingMutations: [{ id: 'm1', at: '2026-10-08T12:00:00.000Z', label: 'Library edited on this device' }],
    });
    renderProfile();
    expect(screen.getByText('Sync history')).toBeInTheDocument();
    expect(screen.getByText(/Offline queue/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use other device' }));
    expect(useBookStore.getState().books[0].title).toBe('Remote title');
    expect(useSyncQueue.getState().hadConflictLastSync).toBe(false);
  });

  it('uses singular wording for a single conflicted book', () => {
    useBookStore.setState({ books: [makeBook({ id: 'only' })], shelves: [] });
    useAuthStore.setState({ user: { id: 'u1' } as never });
    useSyncQueue.setState({
      hadConflictLastSync: true,
      lastConflictBookIds: ['only'],
    });
    renderProfile();
    expect(screen.getByText(/for 1 book/)).toBeInTheDocument();
  });

  it('restores a good snapshot and reports parse failures', async () => {
    useAuthStore.setState({ user: { id: 'u1' } as never });
    useSyncQueue.setState({
      lastGoodSnapshot: JSON.stringify([makeBook({ id: 'snap', title: 'Restored' })]),
      lastGoodSnapshotAt: new Date().toISOString(),
    });
    const first = renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Restore from snapshot/ }));
    expect(await screen.findByText('Library restored from snapshot')).toBeInTheDocument();
    expect(useBookStore.getState().books[0].title).toBe('Restored');
    first.unmount();

    useSyncQueue.setState({ lastGoodSnapshot: '{not-json', lastGoodSnapshotAt: null });
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Restore from snapshot/ }));
    expect(await screen.findByText('Failed to restore snapshot')).toBeInTheDocument();
  });

  it('places the danger zone after every other settings section', () => {
    renderProfile();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent?.trim() ?? '');
    expect(headings.at(-1)).toBe('Danger zone');
    expect(headings.indexOf('Library shortcuts')).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf('Library shortcuts')).toBeLessThan(headings.length - 1);
  });

  it('cancels clearing local data and also completes the confirm path', async () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Clear all local data/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Local data cleared')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear all local data/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear local data' }));
    expect(await screen.findByText('Local data cleared')).toBeInTheDocument();
  });

  it('copies the library link and reports clipboard failure', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Copy library link/ }));
    expect(await screen.findByText('Library link copied')).toBeInTheDocument();

    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: /Copy library link/ }));
    expect(await screen.findByText('Could not copy link')).toBeInTheDocument();
  });

  it('downloads a Spine Scanner CSV and a Goodreads CSV from library data', async () => {
    useBookStore.setState({ books: [makeBook({ locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' })] });
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Download Spine Scanner CSV' }));
    expect(await screen.findByText('Spine Scanner CSV downloaded')).toBeInTheDocument();
    expect(readBackupReminder().lastExportAt).toEqual(expect.any(String));
    fireEvent.click(screen.getByRole('button', { name: 'Download Goodreads CSV' }));
    expect(await screen.findByText('Goodreads CSV downloaded')).toBeInTheDocument();
    expect(readBackupReminder().snoozedUntil).toBeNull();
  });

  it('opens reading stats and the series shelf from the reader profile', () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Open reading stats' }));
    expect(navigate).toHaveBeenCalledWith('/stats');
    fireEvent.click(screen.getByRole('button', { name: 'Open series shelf' }));
    expect(navigate).toHaveBeenCalledWith('/series');
    fireEvent.click(screen.getByRole('button', { name: "Open friends' shelves" }));
    expect(navigate).toHaveBeenCalledWith('/friends');
  });

  it('navigates to import/export and downloads account + diagnostics files', async () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Open reading calendar/ }));
    expect(navigate).toHaveBeenCalledWith('/calendar');
    fireEvent.click(screen.getByRole('button', { name: /Import & export/ }));
    expect(navigate).toHaveBeenCalledWith('/data');
    fireEvent.click(screen.getByRole('button', { name: 'Import from Goodreads or StoryGraph' }));
    expect(navigate).toHaveBeenCalledWith('/data#catalog-import');
    fireEvent.click(screen.getByRole('button', { name: /Download my data/ }));
    expect(await screen.findByText('Account data downloaded')).toBeInTheDocument();
    const exportedAt = readBackupReminder().lastExportAt;
    expect(exportedAt).toEqual(expect.any(String));
    fireEvent.click(screen.getByRole('button', { name: /Download diagnostics/ }));
    expect(await screen.findByText('Diagnostics downloaded')).toBeInTheDocument();
    expect(readBackupReminder().lastExportAt).toBe(exportedAt);
    expect(screen.getByText('Release')).toBeInTheDocument();
    expect(screen.getByText('Environment')).toBeInTheDocument();
  });

  it('cancels the delete-all confirmation', async () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: /Delete all my data/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('All data deleted')).not.toBeInTheDocument();
  });

  it('hides account deletion until a user is signed in', () => {
    renderProfile();
    expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument();
    expect(screen.getByText(/Clear all local data removes books/)).toBeInTheDocument();
  });

  it('requires confirmation before deleting the signed-in account', async () => {
    const signOut = vi.fn();
    useAuthStore.setState({
      user: { id: 'u1', email: 'reader@example.com' } as never,
      signOut,
    });
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    renderProfile();

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('heading', { name: 'Delete this account?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(deleteOwnAccount).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(useBookStore.getState().books).toHaveLength(1);
  });

  it('deletes the signed-in account only after confirmation, then clears local data and signs out', async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    useAuthStore.setState({
      user: { id: 'u1', email: 'reader@example.com' } as never,
      signOut,
    });
    useBookStore.setState({
      books: [makeBook()],
      shelves: [],
      ownerId: 'u1',
      librariesByAccount: {
        other: { books: [makeBook({ id: 'other-book', title: 'Other account' })], shelves: [] },
      },
    });
    renderProfile();

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(await screen.findByText('Account deleted')).toBeInTheDocument();
    expect(deleteOwnAccount).toHaveBeenCalledOnce();
    expect(deleteOwnAccount).toHaveBeenCalledWith('u1');
    expect(signOut).toHaveBeenCalledOnce();
    expect(useBookStore.getState().books).toEqual([]);
    expect(useBookStore.getState().librariesByAccount.other?.books[0]?.title).toBe('Other account');
  });

  it('does not delete if the signed-in account changed during confirmation', async () => {
    const signOut = vi.fn();
    useAuthStore.setState({
      user: { id: 'u1', email: 'reader@example.com' } as never,
      signOut,
    });
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    renderProfile();

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    useAuthStore.setState({
      user: { id: 'u2', email: 'other@example.com' } as never,
      signOut,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(await screen.findByText('The signed-in account changed. Confirm deletion again. Your account was not deleted.')).toBeInTheDocument();
    expect(deleteOwnAccount).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(useBookStore.getState().books).toHaveLength(1);
  });

  it('does not sign out or clear local data when account deletion fails', async () => {
    const signOut = vi.fn();
    deleteOwnAccount.mockResolvedValue({
      ok: false,
      code: 'unavailable',
      message: 'Account deletion is not available on this server yet. Your account was not deleted.',
    });
    useAuthStore.setState({
      user: { id: 'u1', email: 'reader@example.com' } as never,
      signOut,
    });
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    renderProfile();

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(await screen.findByText('Account deletion is not available on this server yet. Your account was not deleted.')).toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();
    expect(useBookStore.getState().books).toHaveLength(1);
    expect(screen.queryByText('Account deleted')).not.toBeInTheDocument();
  });

  it('renders scan statistics with green, amber, and red success rates', () => {
    const now = new Date().toISOString();
    useAnalyticsStore.setState({
      events: [
        { type: 'scan_barcode_success', timestamp: now },
        { type: 'scan_barcode_success', timestamp: now },
        { type: 'scan_barcode_success', timestamp: now },
        { type: 'scan_ocr_success', timestamp: now },
      ],
    });
    const { unmount } = renderProfile();
    expect(screen.getByText('Scan statistics')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    unmount();

    useAnalyticsStore.setState({
      events: [
        { type: 'scan_barcode_success', timestamp: now },
        { type: 'scan_failure', timestamp: now },
      ],
    });
    const mid = renderProfile();
    expect(screen.getByText('50%')).toBeInTheDocument();
    mid.unmount();

    useAnalyticsStore.setState({
      events: [
        { type: 'scan_failure', timestamp: now },
        { type: 'scan_failure', timestamp: now },
        { type: 'scan_barcode_success', timestamp: now },
      ],
    });
    renderProfile();
    expect(screen.getByText('33%')).toBeInTheDocument();
  });

  it('closes the modal via the close button and overlay click', () => {
    const onClose = vi.fn();
    renderProfile({ inline: false, onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(onClose).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
