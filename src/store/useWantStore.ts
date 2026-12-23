import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { bindWantSync, queueWantSync } from '../want/syncWantList.ts';
import {
  addWantedBook,
  removeWantedBook,
  switchWantAccount,
  type WantAccountState,
  type WantDraft,
} from '../want/wantList.ts';
import type { BookEntry } from '../types.ts';

interface WantStore extends WantAccountState {
  addWanted: (draft: WantDraft, library: Array<Pick<BookEntry, 'title' | 'author' | 'isbn'>>) => 'added' | 'owned' | 'wanted' | 'invalid';
  removeWanted: (id: string) => void;
  setWantedHidden: (id: string, hideFromShare: boolean) => void;
  claimOwner: (userId: string | null) => void;
}

export const WANT_STORAGE_KEY = 'spine-scanner-want';

export const useWantStore = create<WantStore>()(
  persist(
    (set, get) => ({
      items: [],
      ownerId: null,
      listsByAccount: {},
      addWanted: (draft, library) => {
        const result = addWantedBook(get().items, draft, library);
        if (result.status === 'added') {
          set({ items: result.items });
          queueWantSync();
        }
        return result.status;
      },
      removeWanted: (id) => {
        const items = removeWantedBook(get().items, id);
        set({ items });
        queueWantSync();
      },
      setWantedHidden: (id, hideFromShare) => {
        const items = get().items.map((item) => (
          item.id === id ? { ...item, hideFromShare } : item
        ));
        set({ items });
        queueWantSync();
      },
      claimOwner: (userId) => {
        set((state) => switchWantAccount(state, userId));
      },
    }),
    {
      name: WANT_STORAGE_KEY,
      partialize: (state) => ({
        items: state.items,
        ownerId: state.ownerId,
        listsByAccount: state.listsByAccount,
      }),
    },
  ),
);

bindWantSync(
  () => useWantStore.getState().items,
  (items) => useWantStore.setState({ items }),
);
