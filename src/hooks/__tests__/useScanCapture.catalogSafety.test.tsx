import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ToastProvider } from '../../components/Toast.tsx';
import { useBookStore } from '../../store/useBookStore.ts';
import { useAuthStore } from '../../store/useAuthStore.ts';
import { useScanCapture } from '../useScanCapture.ts';

describe('catalog work safety at the live write boundary', () => {
  it('never looks up or writes a title-only or invalid-ISBN Auto request', async () => {
    useBookStore.setState({ books: [], shelves: [] });
    useAuthStore.setState({ user: null });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/scan']}><ToastProvider>{children}</ToastProvider></MemoryRouter>
    );
    try {
      const { result } = renderHook(() => useScanCapture(true), { wrapper });
      await act(async () => {
        for (const isbn of ['', '9780306406158']) {
          await expect(result.current.handleLiveAutoAdd({
            title: 'Harbor Field Notes', author: 'Avery North', isbn, confidence: 0.99,
          })).resolves.toEqual({ status: 'skipped' });
        }
      });
      expect(useBookStore.getState().books).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
