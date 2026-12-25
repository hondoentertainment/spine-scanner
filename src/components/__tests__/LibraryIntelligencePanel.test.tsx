import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useBookStore } from '../../store/useBookStore.ts';
import { useReadingSessionStore } from '../../store/useReadingSessionStore.ts';
import type { BookEntry } from '../../types.ts';
import LibraryIntelligencePanel from '../LibraryIntelligencePanel.tsx';
import { downloadTextFile } from '../../utils/downloadTextFile.ts';
vi.mock('../../utils/downloadTextFile.ts', () => ({ downloadTextFile: vi.fn() }));
const copy: BookEntry = {
  id: 'copy-1', isbn: '9780306406157', title: 'Private copy', author: 'Private author', pageCount: 200,
  amazonLink: '', coverImg: '', status: 'to-read', notes: 'private notes', dateAdded: '2026-01-01', shelfIds: [],
  loan: { borrowerName: 'Reader', lentAt: '2026-01-01', dueAt: '2026-02-01' },
};
function renderPanel() {
  return render(<MemoryRouter><LibraryIntelligencePanel /></MemoryRouter>);
}
describe('Library intelligence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBookStore.setState({ books: [copy], shelves: [] });
    useReadingSessionStore.setState({ sessions: [] });
  });
  it('exports a privacy-safe aggregate and requires confirmation for a household return', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Download Hondo reading snapshot' }));
    expect(downloadTextFile).toHaveBeenCalledWith(expect.stringContaining('hondo.life-intelligence.reading.v1'), 'hondo-reading-snapshot.json', 'application/json');
    const exported = vi.mocked(downloadTextFile).mock.calls[0][0];
    expect(exported).not.toContain(copy.title);
    expect(exported).not.toContain('Reader');
    fireEvent.click(screen.getByRole('button', { name: 'Return Private copy' }));
    expect(useBookStore.getState().books[0].loan).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }));
    expect(screen.getByText('No books currently lent out.')).toBeInTheDocument();
  });
  it('records human-entered field measurements and exports the measured log', () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText(/Target books on shelf/), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Detected spines'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Correct initial matches'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Verified new books saved'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('Scan + review + save (seconds)'), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record measured scan' }));
    expect(screen.getByText(/6.0 verified books\/min/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download 1 measured scan' }));
    const records = JSON.parse(vi.mocked(downloadTextFile).mock.calls[0][0]);
    expect(records[0]).toMatchObject({ targetBooks: 10, verifiedSaved: 9, initialRecall: 0.7, speedupVsManual: null });
  });
});
