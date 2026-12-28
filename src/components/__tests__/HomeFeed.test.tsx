import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HomeFeed from '../HomeFeed';
import { ToastProvider } from '../Toast';
import { BACKUP_REMINDER_STORAGE_KEY } from '../../utils/backupReminder';
import { useBookStore } from '../../store/useBookStore';
import { useProfileStore } from '../../store/useProfileStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useSyncQueue } from '../../store/useSyncQueue';
import { DEFAULT_PREFERENCES } from '../../types';
import type { BookEntry } from '../../types';
import { clearRecommendationCache, writeRecommendationCache } from '../../recommendations/cache';
import { libraryFingerprint } from '../../recommendations/rank';

const navigate = vi.fn();

const yearImage = vi.hoisted(() => ({
  canShareImageFiles: vi.fn(() => false),
  renderYearInBooksPng: vi.fn(async () => ({
    blob: new Blob(['png'], { type: 'image/png' }),
    width: 1080,
    height: 1350,
    coversDrawn: 0,
    coversOmitted: 0,
  })),
  shareOrDownloadYearCard: vi.fn(async () => 'downloaded' as const),
}));

vi.mock('../../sharing/yearInBooksImage.ts', async () => {
  const actual = await vi.importActual<typeof import('../../sharing/yearInBooksImage.ts')>('../../sharing/yearInBooksImage.ts');
  return {
    ...actual,
    canShareImageFiles: yearImage.canShareImageFiles,
    renderYearInBooksPng: yearImage.renderYearInBooksPng,
    shareOrDownloadYearCard: yearImage.shareOrDownloadYearCard,
  };
});

vi.mock('../../recommendations/engine.ts', async () => {
  const actual = await vi.importActual<typeof import('../../recommendations/engine.ts')>('../../recommendations/engine.ts');
  return {
    ...actual,
    loadRecommendations: vi.fn(async (books: BookEntry[]) => (
      actual.peekRecommendations(books) ?? { recommendations: [], origin: 'empty' as const, notice: '' }
    )),
    loadLibrarySubjects: vi.fn(async (books: BookEntry[]) => actual.peekLibrarySubjects(books)),
  };
});

vi.mock('../../sharing/readingPersonaImage.ts', async () => {
  const actual = await vi.importActual<typeof import('../../sharing/readingPersonaImage.ts')>('../../sharing/readingPersonaImage.ts');
  return {
    ...actual,
    renderReadingPersonaPng: vi.fn(async () => ({
      blob: new Blob(['png'], { type: 'image/png' }),
      width: 1080,
      height: 1350,
      coversDrawn: 0,
      coversOmitted: 0,
    })),
  };
});
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? crypto.randomUUID(),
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

function renderFeed() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <HomeFeed />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('HomeFeed', () => {
  beforeEach(() => {
    navigate.mockReset();
    yearImage.canShareImageFiles.mockReset();
    yearImage.canShareImageFiles.mockReturnValue(false);
    yearImage.renderYearInBooksPng.mockReset();
    yearImage.renderYearInBooksPng.mockResolvedValue({
      blob: new Blob(['png'], { type: 'image/png' }),
      width: 1080,
      height: 1350,
      coversDrawn: 0,
      coversOmitted: 0,
    });
    yearImage.shareOrDownloadYearCard.mockReset();
    yearImage.shareOrDownloadYearCard.mockResolvedValue('downloaded');
    localStorage.removeItem(BACKUP_REMINDER_STORAGE_KEY);
    useBookStore.setState({ books: [], shelves: [] });
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true } });
    useAuthStore.setState({ user: null, recoveryMode: false });
    useSyncQueue.setState({ pendingChanges: 0, lastSyncedAt: null, lastSyncFailedAt: null, flushing: false });
    clearRecommendationCache();
  });

  it('renders the empty state and starts scanning', () => {
    renderFeed();
    expect(screen.getByRole('heading', { name: 'Reading' })).toBeInTheDocument();
    expect(screen.getByText('Your shelf is empty.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your reading persona' })).toBeInTheDocument();
    expect(screen.getByText('The Open Shelf')).toBeInTheDocument();
    expect(screen.queryByText(/No books yet/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Single book/ }));
    expect(navigate).toHaveBeenCalledWith('/scan');
    fireEvent.click(screen.getByRole('button', { name: 'Live shelf' }));
    expect(navigate).toHaveBeenLastCalledWith('/scan?mode=shelf', { state: { returnOnShelfExit: true } });
  });

  it('keeps an active reading streak on the empty shelf', () => {
    useProfileStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        onboardingCompleted: true,
        currentStreak: 3,
        longestStreak: 5,
      },
    });
    renderFeed();
    expect(screen.getByRole('region', { name: /reading streak/i })).toBeInTheDocument();
    expect(screen.getByText('3-day streak')).toBeInTheDocument();
    expect(screen.getByText('Best: 5 days')).toBeInTheDocument();
    expect(screen.getByText('Your shelf is empty.')).toBeInTheDocument();
  });

  it('offers an ISBN field and a Goodreads import from the empty shelf', () => {
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: 'Type an ISBN' }));
    expect(navigate).toHaveBeenCalledWith('/scan?focus=isbn');
    fireEvent.click(screen.getByRole('button', { name: 'Import from Goodreads or StoryGraph' }));
    expect(navigate).toHaveBeenCalledWith('/data#catalog-import');
    fireEvent.click(screen.getByRole('button', { name: 'Reading calendar' }));
    expect(navigate).toHaveBeenCalledWith('/calendar');
  });

  it('navigates from hero actions', () => {
    useBookStore.setState({ books: [makeBook()] });
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: /Add books/ }));
    expect(navigate).toHaveBeenCalledWith('/scan');
    fireEvent.click(screen.getByRole('button', { name: 'Live shelf' }));
    expect(navigate).toHaveBeenLastCalledWith('/scan?mode=shelf', { state: { returnOnShelfExit: true } });
    fireEvent.click(screen.getByRole('button', { name: /Open library/ }));
    expect(navigate).toHaveBeenCalledWith('/library');
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar' }));
    expect(navigate).toHaveBeenCalledWith('/calendar');
  });

  it('shows a singular pending sync strip for a signed-in user', () => {
    useAuthStore.setState({ user: { id: 'u1' } as never });
    useSyncQueue.setState({ pendingChanges: 1, lastSyncedAt: null });
    renderFeed();
    expect(screen.getByText('1 local change waiting to sync')).toBeInTheDocument();
  });

  it('shows a plural pending sync strip', () => {
    useAuthStore.setState({ user: { id: 'u1' } as never });
    useSyncQueue.setState({ pendingChanges: 3, lastSyncedAt: null });
    renderFeed();
    expect(screen.getByText('3 local changes waiting to sync')).toBeInTheDocument();
  });

  it('shows last-synced copy when there are no pending changes', () => {
    useAuthStore.setState({ user: { id: 'u1' } as never });
    useSyncQueue.setState({ pendingChanges: 0, lastSyncedAt: new Date().toISOString() });
    renderFeed();
    expect(screen.getByText(/Last synced/)).toBeInTheDocument();
  });

  it('hides the sync strip when signed out', () => {
    useSyncQueue.setState({ pendingChanges: 2, lastSyncedAt: new Date().toISOString() });
    renderFeed();
    expect(screen.queryByText(/waiting to sync/)).not.toBeInTheDocument();
  });

  it('leads with reading activity before suggestions and goals', () => {
    useProfileStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        onboardingCompleted: true,
        readingGoalBooksPerYear: 12,
      },
    });
    useBookStore.setState({
      books: [makeBook({ id: 'reading-now', title: 'Piranesi', status: 'reading' })],
    });
    renderFeed();
    const activity = screen.getByRole('heading', { name: 'Reading activity' });
    const suggestions = screen.getByRole('region', { name: 'Recommended for your shelves' });
    const goals = screen.getByRole('region', { name: 'Reading goals this year' });
    expect(activity.compareDocumentPosition(suggestions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(suggestions.compareDocumentPosition(goals) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders book and page goals and links to profile', () => {
    useProfileStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        onboardingCompleted: true,
        readingGoalBooksPerYear: 12,
        readingGoalPagesPerYear: 4000,
      },
    });
    useBookStore.setState({
      books: [
        makeBook({
          id: 'finished',
          status: 'read',
          finishedAt: `${new Date().getFullYear()}-02-01T00:00:00.000Z`,
          pageCount: 200,
        }),
      ],
    });
    renderFeed();
    expect(screen.getByLabelText('Reading goals this year')).toBeInTheDocument();
    expect(screen.getByText('Books finished')).toBeInTheDocument();
    expect(screen.getByText('Pages finished')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Adjust goals in profile/ }));
    expect(navigate).toHaveBeenCalledWith('/profile');
  });

  it('shows a streak and the longer best-streak note', () => {
    useBookStore.setState({ books: [makeBook()] });
    useProfileStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        onboardingCompleted: true,
        currentStreak: 3,
        longestStreak: 10,
      },
    });
    renderFeed();
    expect(screen.getByText('3-day streak')).toBeInTheDocument();
    expect(screen.getByText('Best: 10 days')).toBeInTheDocument();
  });

  it('omits the best-streak note when it is not higher', () => {
    useBookStore.setState({ books: [makeBook()] });
    useProfileStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        onboardingCompleted: true,
        currentStreak: 4,
        longestStreak: 4,
      },
    });
    renderFeed();
    expect(screen.getByText('4-day streak')).toBeInTheDocument();
    expect(screen.queryByText(/Best:/)).not.toBeInTheDocument();
  });

  it('surfaces an incomplete series and navigates to the library filter', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 's1', title: 'Book 1', seriesName: 'The Expanse', status: 'read', isbn: '1111111111111' }),
        makeBook({ id: 's2', title: 'Book 2', seriesName: 'The Expanse', status: 'to-read', isbn: '2222222222222' }),
        makeBook({ id: 'solo', title: 'Standalone', seriesName: 'Only One', status: 'to-read', isbn: '3333333333333' }),
        makeBook({
          id: 'done-a',
          title: 'Finished A',
          seriesName: 'Complete Series',
          status: 'read',
          isbn: '4444444444444',
        }),
        makeBook({
          id: 'done-b',
          title: 'Finished B',
          seriesName: 'Complete Series',
          status: 'read',
          isbn: '5555555555555',
        }),
      ],
    });
    renderFeed();
    expect(screen.getByLabelText('Continue a series')).toBeInTheDocument();
    expect(screen.getByLabelText('Continue a series')).toHaveTextContent('The Expanse');
    fireEvent.click(screen.getByRole('button', { name: /View series/ }));
    expect(navigate).toHaveBeenCalledWith(`/series?name=${encodeURIComponent('The Expanse')}`);
  });

  it('renders year-in-books stats including a singular busiest month', () => {
    const year = new Date().getFullYear();
    useBookStore.setState({
      books: [
        makeBook({
          id: 'y1',
          title: 'January One',
          status: 'read',
          finishedAt: `${year}-01-10T00:00:00.000Z`,
          pageCount: 100,
        }),
        makeBook({
          id: 'y2',
          title: 'January Two',
          status: 'read',
          finishedAt: `${year}-01-20T00:00:00.000Z`,
          pageCount: 50,
        }),
      ],
    });
    renderFeed();
    const yearCard = screen.getByLabelText('Your reading year');
    expect(yearCard).toBeInTheDocument();
    expect(yearCard).toHaveTextContent('books finished');
    expect(screen.getByText(/January \(2 books\)/)).toBeInTheDocument();
  });

  it('uses singular book wording for a one-book busiest month when two months have finishes', () => {
    const year = new Date().getFullYear();
    useBookStore.setState({
      books: [
        makeBook({
          id: 'y1',
          title: 'March book',
          status: 'read',
          finishedAt: `${year}-03-10T00:00:00.000Z`,
          pageCount: 80,
        }),
        makeBook({
          id: 'y2',
          title: 'June book',
          status: 'read',
          finishedAt: `${year}-06-10T00:00:00.000Z`,
          pageCount: 90,
        }),
      ],
    });
    renderFeed();
    expect(screen.getByText(/\(1 book\)/)).toBeInTheDocument();
  });

  it('shows a singular review-queue banner', () => {
    useBookStore.setState({
      books: [makeBook({ id: 'r1', needsReview: true, title: 'Needs review' })],
    });
    renderFeed();
    expect(screen.getByText('1 book needs a quick metadata check.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open queue/ }));
    expect(navigate).toHaveBeenCalledWith('/library?review=1');
  });

  it('pluralizes the review-queue banner', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'r1', needsReview: true, title: 'One' }),
        makeBook({ id: 'r2', needsReview: true, title: 'Two', isbn: '9780544003415' }),
      ],
    });
    renderFeed();
    expect(screen.getByText('2 books need a quick metadata check.')).toBeInTheDocument();
  });

  it('opens shelf recommendations from home', () => {
    useBookStore.setState({ books: [makeBook({ title: 'Dune' })] });
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: 'See recommendations' }));
    expect(navigate).toHaveBeenCalledWith('/recommendations');
  });

  it('lists unowned suggestions and leaves owned want-to-read books off that list', () => {
    const books = [
      makeBook({ id: 'reading', title: 'Dune', author: 'Frank Herbert', status: 'reading', isbn: '9780441172719', dateAdded: isoDaysAgo(1) }),
      makeBook({ id: 'want', title: 'Neuromancer', author: 'William Gibson', status: 'to-read', isbn: '9780441569595', dateAdded: isoDaysAgo(2) }),
    ];
    writeRecommendationCache({
      fingerprint: libraryFingerprint(books),
      fetchedAt: Date.now(),
      recommendations: [
        {
          id: 'isbn:9780441013593',
          title: 'Dune Messiah',
          author: 'Frank Herbert',
          isbn: '9780441013593',
          isbns: ['9780441013593'],
          pageCount: 336,
          coverImg: '',
          reason: 'Because you own Dune',
          becauseTitles: ['Dune'],
          source: 'open_library',
        },
        {
          id: 'owned-want',
          title: 'Neuromancer',
          author: 'William Gibson',
          isbn: '9780441569595',
          isbns: ['9780441569595'],
          pageCount: 271,
          coverImg: '',
          reason: 'Because you own Dune',
          becauseTitles: ['Dune'],
          source: 'open_library',
        },
      ],
    });
    useBookStore.setState({ books });
    renderFeed();
    const unowned = screen.getByLabelText('Recommended for your shelves');
    expect(unowned).toHaveTextContent('Dune Messiah');
    expect(unowned).toHaveTextContent('Because you own Dune');
    expect(unowned).not.toHaveTextContent('Neuromancer');
    expect(screen.queryByText('From your want-to-read list')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Dune Messiah/ }));
    expect(navigate).toHaveBeenCalledWith('/recommendations');
  });

  it('renders recently-added stories and activity cards with relative dates', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'today', title: 'Today Book', dateAdded: isoDaysAgo(0), status: 'reading' }),
        makeBook({ id: 'yest', title: 'Yesterday Book', dateAdded: isoDaysAgo(1), isbn: '9780000000002' }),
        makeBook({ id: 'mid', title: 'Midweek Book', dateAdded: isoDaysAgo(3), isbn: '9780000000003' }),
        makeBook({ id: 'old', title: 'Older Book', dateAdded: isoDaysAgo(20), isbn: '9780000000004', status: 'read' }),
      ],
    });
    renderFeed();
    expect(screen.getByLabelText('Recently added')).toBeInTheDocument();
    expect(screen.getByText('Added Today')).toBeInTheDocument();
    expect(screen.getByText('Added Yesterday')).toBeInTheDocument();
    expect(screen.getByText('Added 3 days ago')).toBeInTheDocument();
    expect(screen.getAllByText('Want to read').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Finished').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Today Book', exact: true }));
    expect(navigate).toHaveBeenCalledWith(`/library?isbn=${encodeURIComponent('9780141036144')}`);
    fireEvent.click(screen.getByRole('button', { name: 'Older Book', exact: true }));
    expect(navigate).toHaveBeenCalledWith(`/library?isbn=${encodeURIComponent('9780000000004')}`);
  });

  it('shows loans that are due soon and opens the lent-out library', () => {
    useBookStore.setState({
      books: [
        makeBook({
          id: 'lent',
          title: 'Borrowed Copy',
          isbn: '9780000000099',
          loan: { borrowerName: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: isoDaysAgo(-2).slice(0, 10) },
        }),
      ],
    });
    renderFeed();
    expect(screen.getByLabelText('Lent out')).toBeInTheDocument();
    expect(screen.getByText(/Ada/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View lent books' }));
    expect(navigate).toHaveBeenCalledWith('/library?lent=1');
  });

  it('caps the activity list and links to the rest of the library', () => {
    useBookStore.setState({
      books: Array.from({ length: 16 }, (_, index) => makeBook({
        id: `cap-${index}`,
        title: `Shelf Book ${index}`,
        isbn: `978000000${String(index).padStart(4, '0')}`,
        status: 'to-read',
        dateAdded: isoDaysAgo(index),
      })),
    });
    renderFeed();
    expect(screen.getAllByText('Shelf Book 0').length).toBeGreaterThan(0);
    expect(within(screen.getByRole('region', { name: 'Activity' })).queryByText('Shelf Book 15')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /See all 16 books in your library/ }));
    expect(navigate).toHaveBeenCalledWith('/library');
  });

  it('nudges a library of 10 books to export, and snoozes after Remind me later', () => {
    useBookStore.setState({
      books: Array.from({ length: 10 }, (_, index) => makeBook({
        id: `backup-${index}`,
        title: `Backup Book ${index}`,
        isbn: `978100000${String(index).padStart(4, '0')}`,
      })),
    });
    renderFeed();
    expect(screen.getByRole('region', { name: 'Backup reminder' })).toHaveTextContent(
      '10 books are only in this browser',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remind me in 30 days' }));
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('hides the backup reminder while onboarding is unfinished', () => {
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: false } });
    useBookStore.setState({
      books: Array.from({ length: 12 }, (_, index) => makeBook({
        id: `tour-${index}`,
        isbn: `978200000${String(index).padStart(4, '0')}`,
      })),
    });
    renderFeed();
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('does not show goals, streak, series, or year stats when those conditions are empty', () => {
    renderFeed();
    expect(screen.queryByLabelText('Reading goals this year')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reading streak')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Continue a series')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Your reading year')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your reading persona' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /download image|share image/i })).not.toBeInTheDocument();
  });

  function finishThisYear(id: string, title: string, coverImg = '') {
    const year = new Date().getFullYear();
    return makeBook({
      id,
      title,
      status: 'read',
      finishedAt: `${year}-03-10T00:00:00.000Z`,
      pageCount: 120,
      coverImg,
    });
  }

  it('downloads a year image made from the books on this device', async () => {
    const year = new Date().getFullYear();
    useBookStore.setState({
      books: [finishThisYear('share-1', 'Piranesi', 'https://cdn.example/piranesi.jpg')],
    });
    renderFeed();
    expect(screen.getByText('Uses the books on this device. Works offline.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download image' }));
    expect(await screen.findByText('Image downloaded.')).toBeInTheDocument();
    expect(yearImage.renderYearInBooksPng).toHaveBeenCalledWith(expect.objectContaining({
      currentYear: year,
      booksRead: 1,
      coverSrcs: ['https://cdn.example/piranesi.jpg'],
    }));
    expect(yearImage.shareOrDownloadYearCard).toHaveBeenCalledWith(
      expect.any(Blob),
      `${year}-in-books.png`,
      expect.objectContaining({
        title: `${year} in books`,
        text: `1 book finished in ${year}`,
        filename: `${year}-in-books.png`,
      }),
    );
  });

  it('shares the year image when the device can share files', async () => {
    yearImage.canShareImageFiles.mockReturnValue(true);
    yearImage.shareOrDownloadYearCard.mockResolvedValue('shared');
    useBookStore.setState({ books: [finishThisYear('share-2', 'Circe')] });
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: 'Share image' }));
    expect(await screen.findByText('Shared from this device.')).toBeInTheDocument();
  });

  it('stays quiet when the share sheet is cancelled', async () => {
    yearImage.shareOrDownloadYearCard.mockResolvedValue('cancelled');
    useBookStore.setState({ books: [finishThisYear('share-3', 'Dune')] });
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: 'Download image' }));
    await waitFor(() => expect(yearImage.shareOrDownloadYearCard).toHaveBeenCalled());
    expect(screen.queryByText('Image downloaded.')).not.toBeInTheDocument();
    expect(screen.queryByText('Shared from this device.')).not.toBeInTheDocument();
    expect(screen.queryByText('Could not create the image.')).not.toBeInTheDocument();
  });

  it('ignores a second tap while the image is being made', async () => {
    let release: (() => void) | undefined;
    yearImage.renderYearInBooksPng.mockImplementation(
      () => new Promise((resolve) => {
        release = () => resolve({
          blob: new Blob(['png'], { type: 'image/png' }),
          width: 1080,
          height: 1350,
          coversDrawn: 0,
          coversOmitted: 0,
        });
      }),
    );
    useBookStore.setState({ books: [finishThisYear('share-4', 'Kindred')] });
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: 'Download image' }));
    const pending = screen.getByRole('button', { name: 'Creating image…' });
    expect(pending).toBeDisabled();
    fireEvent.click(pending);
    expect(yearImage.renderYearInBooksPng).toHaveBeenCalledTimes(1);
    release?.();
    expect(await screen.findByText('Image downloaded.')).toBeInTheDocument();
  });

  it('shows an error when the image cannot be created', async () => {
    yearImage.renderYearInBooksPng.mockRejectedValue(new Error('canvas'));
    useBookStore.setState({ books: [finishThisYear('share-5', 'Parable')] });
    renderFeed();
    fireEvent.click(screen.getByRole('button', { name: 'Download image' }));
    expect(await screen.findByText('Could not create the image.')).toBeInTheDocument();
    expect(yearImage.shareOrDownloadYearCard).not.toHaveBeenCalled();
  });

  it('asks for another tap when sharing starts after the picture is painted', async () => {
    yearImage.canShareImageFiles.mockReturnValue(true);
    yearImage.shareOrDownloadYearCard
      .mockResolvedValueOnce('needs-gesture')
      .mockResolvedValueOnce('shared');
    useBookStore.setState({ books: [finishThisYear('share-6', 'Circe')] });
    renderFeed();
    await waitFor(() => expect(yearImage.renderYearInBooksPng).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Share image' }));
    expect(await screen.findByText('Image ready. Tap Share image again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Share image' }));
    expect(await screen.findByText('Shared from this device.')).toBeInTheDocument();
    expect(yearImage.renderYearInBooksPng).toHaveBeenCalledTimes(1);
    expect(yearImage.shareOrDownloadYearCard).toHaveBeenCalledTimes(2);
  });
});
