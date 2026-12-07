import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ShareLinkPanel from '../ShareLinkPanel';
import { useAuthStore } from '../../store/useAuthStore';
import {
  createShareLink,
  fetchActiveShare,
  revokeShareLink,
  shareDirectoryAvailable,
} from '../../sharing/shareClient';

vi.mock('../../sharing/shareClient', () => ({
  shareDirectoryAvailable: vi.fn(() => true),
  fetchActiveShare: vi.fn(async () => null),
  createShareLink: vi.fn(),
  revokeShareLink: vi.fn(),
  ShareRequestError: class ShareRequestError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ShareRequestError';
    }
  },
}));

const available = vi.mocked(shareDirectoryAvailable);
const fetchActive = vi.mocked(fetchActiveShare);
const create = vi.mocked(createShareLink);
const revoke = vi.mocked(revokeShareLink);

describe('ShareLinkPanel', () => {
  beforeEach(() => {
    available.mockReset();
    available.mockReturnValue(true);
    fetchActive.mockReset();
    fetchActive.mockResolvedValue(null);
    create.mockReset();
    revoke.mockReset();
    useAuthStore.setState({ user: null });
  });

  it('asks a signed-out reader to sign in', () => {
    render(
      <MemoryRouter>
        <ShareLinkPanel target="want_to_read" title="Want to read" books={[]} wanted={[]} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/profile');
    expect(screen.queryByRole('button', { name: 'Create public link' })).not.toBeInTheDocument();
  });

  it('creates a link, copies it, and revokes it', async () => {
    useAuthStore.setState({ user: { id: 'ada' } as never });
    create.mockResolvedValue({
      slug: 'a'.repeat(32),
      url: 'https://spine-scanner.vercel.app/s/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(
      <MemoryRouter>
        <ShareLinkPanel
          target="shelf"
          title="Sci-Fi"
          shelfId="sf"
          books={[{ title: 'Dune', author: 'Frank Herbert', coverImg: '' }]}
        />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Create public link' }));
    const field = await screen.findByLabelText('Share link');
    expect(field).toHaveValue('https://spine-scanner.vercel.app/s/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }));
    expect(await screen.findByText(/Link revoked/)).toBeInTheDocument();
    expect(revoke).toHaveBeenCalledWith('ada', 'a'.repeat(32));
    expect(screen.queryByLabelText('Share link')).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
