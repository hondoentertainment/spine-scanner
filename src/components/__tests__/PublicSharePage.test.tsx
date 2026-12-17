import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PublicSharePage from '../PublicSharePage';
import { fetchPublicShare } from '../../sharing/shareClient';

vi.mock('../../sharing/shareClient', () => ({
  fetchPublicShare: vi.fn(),
}));

const fetchShare = vi.mocked(fetchPublicShare);

function renderShare(slug = 'a'.repeat(32)) {
  return render(
    <MemoryRouter initialEntries={[`/s/${slug}`]}>
      <Routes>
        <Route path="/s/:slug" element={<PublicSharePage />} />
        <Route path="/home" element={<div>Home</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PublicSharePage', () => {
  beforeEach(() => {
    fetchShare.mockReset();
  });

  it('shows covers, titles, and authors, and invites the viewer to try the app', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: 'https://covers.example/dune.jpg',
      }],
    });
    renderShare();
    expect(await screen.findByRole('heading', { name: 'Sci-Fi' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dune' })).toBeInTheDocument();
    expect(screen.getByText('Frank Herbert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try Spine Scanner' })).toHaveAttribute('href', '/home');
    expect(screen.queryByText(/E2E_PRIVATE_NOTE/)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toContain('Sci-Fi');
      expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toContain('Sci-Fi');
      expect(document.head.querySelector('meta[property="og:description"]')?.getAttribute('content')).toContain('Dune');
    });
  });

  it('tells a logged-out viewer when the link was revoked', async () => {
    fetchShare.mockResolvedValue({ found: false });
    renderShare();
    expect(await screen.findByRole('heading', { name: 'This link is no longer available' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Shared books' })).not.toBeInTheDocument();
  });

  it('explains a failed load without showing a catalog', async () => {
    fetchShare.mockRejectedValue(new Error('offline'));
    renderShare();
    expect(await screen.findByRole('heading', { name: 'Could not load this link' })).toBeInTheDocument();
  });
});
