import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReadingPersonaCard from '../ReadingPersonaCard.tsx';
import { writeCachedSubjects, clearRecommendationCache } from '../../recommendations/cache.ts';
import type { BookEntry } from '../../types.ts';

const personaImage = vi.hoisted(() => ({
  renderReadingPersonaPng: vi.fn(async () => ({
    blob: new Blob(['png'], { type: 'image/png' }),
    width: 1080,
    height: 1350,
    coversDrawn: 0,
    coversOmitted: 0,
  })),
}));

const share = vi.hoisted(() => ({
  canShareImageFiles: vi.fn(() => false),
  shareOrDownloadYearCard: vi.fn(async () => 'downloaded' as const),
}));

vi.mock('../../sharing/readingPersonaImage.ts', async () => {
  const actual = await vi.importActual<typeof import('../../sharing/readingPersonaImage.ts')>('../../sharing/readingPersonaImage.ts');
  return {
    ...actual,
    renderReadingPersonaPng: personaImage.renderReadingPersonaPng,
  };
});

vi.mock('../../sharing/yearInBooksImage.ts', async () => {
  const actual = await vi.importActual<typeof import('../../sharing/yearInBooksImage.ts')>('../../sharing/yearInBooksImage.ts');
  return {
    ...actual,
    canShareImageFiles: share.canShareImageFiles,
    shareOrDownloadYearCard: share.shareOrDownloadYearCard,
  };
});

vi.mock('../../recommendations/engine.ts', async () => {
  const actual = await vi.importActual<typeof import('../../recommendations/engine.ts')>('../../recommendations/engine.ts');
  return {
    ...actual,
    loadLibrarySubjects: vi.fn(async (books: BookEntry[]) => actual.peekLibrarySubjects(books)),
  };
});

const book = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book',
  isbn: '9780141036144',
  title: 'Meditations',
  author: 'Marcus Aurelius',
  pageCount: 180,
  amazonLink: '',
  coverImg: '',
  status: 'read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('ReadingPersonaCard', () => {
  beforeEach(() => {
    personaImage.renderReadingPersonaPng.mockClear();
    share.canShareImageFiles.mockReturnValue(false);
    share.shareOrDownloadYearCard.mockReset();
    share.shareOrDownloadYearCard.mockResolvedValue('downloaded');
    clearRecommendationCache();
  });

  it('shows a graceful empty persona and does not offer a share', () => {
    render(<ReadingPersonaCard books={[]} />);
    expect(screen.getByRole('region', { name: 'Your reading persona' })).toBeInTheDocument();
    expect(screen.getByText('The Open Shelf')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /download persona|share persona/i })).not.toBeInTheDocument();
  });

  it('names a persona from cached subject tags and downloads the PNG', async () => {
    writeCachedSubjects('9780141036144', ['philosophy', 'ethics'], Date.now());
    render(<ReadingPersonaCard books={[
      book({ id: 'a' }),
      book({ id: 'b', isbn: '9780140449334', title: 'The Histories', author: 'Herodotus' }),
      book({ id: 'c', isbn: '9780140442106', title: 'Essays', author: 'Michel de Montaigne' }),
    ]} />);
    expect(screen.getByText('The Curious Humanist')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download persona' }));
    expect(await screen.findByText('Image downloaded.')).toBeInTheDocument();
    expect(personaImage.renderReadingPersonaPng).toHaveBeenCalled();
    expect(share.shareOrDownloadYearCard).toHaveBeenCalledWith(
      expect.any(Blob),
      'reading-persona.png',
      expect.objectContaining({ title: 'The Curious Humanist', filename: 'reading-persona.png' }),
    );
  });

  it('tells a tiny shelf that the portrait will sharpen', () => {
    render(<ReadingPersonaCard books={[book({ id: 'tiny' })]} />);
    expect(screen.getByText(/portrait will sharpen/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download persona' })).toBeInTheDocument();
  });

  it('shares when the device can share files', async () => {
    share.canShareImageFiles.mockReturnValue(true);
    share.shareOrDownloadYearCard.mockResolvedValue('shared');
    render(<ReadingPersonaCard books={[book({ id: 'share' }), book({ id: 'share-2', isbn: '9780140449334' }), book({ id: 'share-3', isbn: '9780140442106' })]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share persona' }));
    await waitFor(() => expect(screen.getByText('Shared from this device.')).toBeInTheDocument());
  });
});
