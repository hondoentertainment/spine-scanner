import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../ErrorBoundary';
import { reloadForChunkError } from '../../lib/chunkRecovery';

vi.mock('../../lib/chunkRecovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/chunkRecovery')>(),
  reloadForChunkError: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

describe('ErrorBoundary stale lazy module', () => {
  it('shows a safe app-reload action for the exact iPhone MIME error, not a broken React retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const BrokenWishlist = () => {
      throw new TypeError("'text/html' is not a valid JavaScript MIME type for module script 'https://spine-scanner.vercel.app/assets/WantToReadPage-BsX3AbqU.js'.");
    };
    render(<ErrorBoundary><BrokenWishlist /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('SpineScanner needs to refresh');
    expect(screen.getByRole('alert')).toHaveTextContent('saved books and pending scans');
    expect(reloadForChunkError).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Reload app' }));
    expect(reloadForChunkError).toHaveBeenCalledWith(true);
  });
});
