import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BackupReminder from '../BackupReminder';
import DataManagement from '../DataManagement';
import { ToastProvider } from '../Toast';
import { useBookStore } from '../../store/useBookStore';
import { useProfileStore } from '../../store/useProfileStore';
import { DEFAULT_PREFERENCES } from '../../types';
import type { BookEntry } from '../../types';
import {
  BACKUP_REMINDER_STORAGE_KEY,
  readBackupReminder,
  recordBackupExport,
} from '../../utils/backupReminder';

vi.mock('../../hooks/useBookLookup', () => ({
  useBookLookup: () => ({
    lookupByIsbn: vi.fn(),
    refreshMetadata: vi.fn(),
    loading: false,
    error: null,
  }),
}));

const makeBook = (index: number): BookEntry => ({
  id: `book-${index}`,
  isbn: `978000000${String(index).padStart(4, '0')}`,
  title: `Shelf Book ${index}`,
  author: 'Ada Lovelace',
  pageCount: 200,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: ['fiction'],
});

function books(count: number): BookEntry[] {
  return Array.from({ length: count }, (_, index) => makeBook(index));
}

function renderReminder(path?: string) {
  const ui = (
    <ToastProvider>
      <BackupReminder />
    </ToastProvider>
  );
  if (!path) return render(ui);
  return render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);
}

describe('BackupReminder', () => {
  let filename = '';
  const blobs: Blob[] = [];

  beforeEach(() => {
    filename = '';
    blobs.length = 0;
    localStorage.clear();
    window.history.pushState({}, '', '/');
    useBookStore.setState({ books: [], shelves: [] });
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true } });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      blobs.push(value as Blob);
      return 'blob:backup';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stays quiet for a small library, during onboarding, and on a share page', () => {
    useBookStore.setState({ books: books(9), shelves: [] });
    const small = renderReminder();
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
    small.unmount();

    useBookStore.setState({ books: books(12), shelves: [] });
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: false } });
    const onboarding = renderReminder();
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
    onboarding.unmount();

    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true } });
    renderReminder('/s/public-shelf');
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('downloads a JSON backup in one tap and then hides', async () => {
    useBookStore.setState({
      books: books(12),
      shelves: [{ id: 'fiction', name: 'Fiction', color: '#6366f1' }],
    });
    renderReminder();

    expect(screen.getByRole('region', { name: 'Backup reminder' })).toHaveTextContent(
      '12 books are only in this browser. Export a JSON backup to keep a copy.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));

    expect(filename).toBe(`spinescanner_${new Date().toISOString().slice(0, 10)}.json`);
    expect(await blobs[0].text()).toContain('Fiction');
    expect(readBackupReminder().lastExportAt).toEqual(expect.any(String));
    expect(screen.getByText('JSON backup downloaded')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('snoozes for 30 days', () => {
    useBookStore.setState({ books: books(10), shelves: [] });
    renderReminder();
    fireEvent.click(screen.getByRole('button', { name: 'Remind me in 30 days' }));
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();

    const snoozedUntil = Date.parse(readBackupReminder().snoozedUntil ?? '');
    expect(snoozedUntil - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    expect(snoozedUntil - Date.now()).toBeLessThanOrEqual(30 * 24 * 60 * 60 * 1000);

    renderReminder();
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('hides after a backup export from elsewhere on the page', () => {
    useBookStore.setState({ books: books(10), shelves: [] });
    render(
      <ToastProvider>
        <button type="button" onClick={() => recordBackupExport('goodreads')}>Download Goodreads CSV</button>
        <BackupReminder />
      </ToastProvider>,
    );
    expect(screen.getByRole('region', { name: 'Backup reminder' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download Goodreads CSV' }));
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('shows when the last backup is at least 30 days old', () => {
    recordBackupExport('spine', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
    useBookStore.setState({ books: books(11), shelves: [] });
    renderReminder();
    expect(screen.getByRole('region', { name: 'Backup reminder' })).toHaveTextContent(/The last backup was 30 days ago/);
  });
});

describe('Data page backup exports', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '';
    useBookStore.setState({ books: [makeBook(1)], shelves: [] });
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES, onboardingCompleted: true } });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '';
  });

  function exportAs(formatLabel: string, exportName: RegExp) {
    fireEvent.click(screen.getByRole('button', { name: formatLabel }));
    fireEvent.click(screen.getByRole('button', { name: exportName }));
  }

  it('shows the reminder on the export tab once the library is large enough', () => {
    useBookStore.setState({ books: books(12), shelves: [] });
    render(
      <ToastProvider>
        <DataManagement />
      </ToastProvider>,
    );
    expect(screen.getByRole('region', { name: 'Backup reminder' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Import' }));
    expect(screen.queryByRole('region', { name: 'Backup reminder' })).not.toBeInTheDocument();
  });

  it('records JSON, Spine Scanner CSV, and Goodreads CSV, and ignores the other downloads', () => {
    render(
      <ToastProvider>
        <DataManagement />
      </ToastProvider>,
    );

    localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, JSON.stringify({
      lastExportAt: '2020-01-01T00:00:00.000Z',
      snoozedUntil: '2020-02-01T00:00:00.000Z',
    }));

    exportAs('HTML (Print-friendly)', /Export \(HTML\)/);
    exportAs('LibraryThing TSV', /Export \(LIBRARYTHING\)/);
    exportAs('StoryGraph CSV', /Export \(STORYGRAPH\)/);
    fireEvent.click(screen.getByRole('button', { name: /Export reading calendar/ }));
    fireEvent.click(screen.getByRole('button', { name: /Export to Notion/ }));
    expect(readBackupReminder()).toEqual({
      lastExportAt: '2020-01-01T00:00:00.000Z',
      snoozedUntil: '2020-02-01T00:00:00.000Z',
    });

    fireEvent.click(screen.getByRole('button', { name: 'JSON (Full Backup)' }));
    fireEvent.click(screen.getByRole('button', { name: /Export \(JSON\)/ }));
    const jsonExport = readBackupReminder().lastExportAt;
    expect(jsonExport).not.toBe('2020-01-01T00:00:00.000Z');
    expect(readBackupReminder().snoozedUntil).toBeNull();

    localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, JSON.stringify({
      lastExportAt: '2020-01-01T00:00:00.000Z',
      snoozedUntil: null,
    }));
    exportAs('Spine Scanner CSV', /Export \(SPINE\)/);
    expect(readBackupReminder().lastExportAt).not.toBe('2020-01-01T00:00:00.000Z');

    localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, JSON.stringify({
      lastExportAt: '2020-01-01T00:00:00.000Z',
      snoozedUntil: null,
    }));
    exportAs('Goodreads CSV', /Export \(GOODREADS\)/);
    expect(readBackupReminder().lastExportAt).not.toBe('2020-01-01T00:00:00.000Z');
    expect(jsonExport).toEqual(expect.any(String));
  });
});
