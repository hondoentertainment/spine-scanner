import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ToastProvider } from '../../components/Toast.tsx';
import { useAuthStore } from '../../store/useAuthStore.ts';
import { useBookStore } from '../../store/useBookStore.ts';
import { resetScanShelfTagStore, useScanShelfTagStore } from '../../store/useScanShelfTagStore.ts';
import { clearLookupCache } from '../useBookLookup.ts';
import { useScanCapture } from '../useScanCapture.ts';

const ISBN = '9780141036144';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe('late scan batch membership', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearLookupCache();
    resetScanShelfTagStore();
    useBookStore.setState({ books: [], shelves: [] });
    useAuthStore.setState({ user: null });
  });

  it('does not restore a cleared batch when a live lookup finishes after leaving scan', async () => {
    const google = deferred<{ ok: boolean; json: () => Promise<unknown> }>();
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (String(url).includes('googleapis.com')) return google.promise;
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }));

    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/scan']}><ToastProvider>{children}</ToastProvider></MemoryRouter>
    );
    const { result } = renderHook(() => useScanCapture(true), { wrapper });

    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = result.current.handleLiveAutoAdd({
        title: 'Dune',
        author: 'Herbert',
        isbn: ISBN,
        confidence: 0.99,
      });
    });

    act(() => {
      useScanShelfTagStore.getState().clearLastBatch();
      useScanShelfTagStore.getState().rememberBatch(['next-session']);
    });

    await act(async () => {
      google.resolve({
        ok: true,
        json: () => Promise.resolve({
          totalItems: 1,
          items: [{
            volumeInfo: {
              title: 'Dune',
              authors: ['Frank Herbert'],
              pageCount: 412,
              industryIdentifiers: [{ type: 'ISBN_13', identifier: ISBN }],
            },
          }],
        }),
      });
      await pending;
    });

    expect(useBookStore.getState().books.some((book) => book.isbn === ISBN)).toBe(true);
    expect(useScanShelfTagStore.getState().lastBatchIds).toEqual(['next-session']);
  });
});
