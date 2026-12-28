import AsyncStorage from '@react-native-async-storage/async-storage';
import { createJSONStorage } from 'zustand/middleware';
import { bindRestoredLibrary, createAuthStore, createLibraryStore } from '@spine/shared';
import { supabase } from './lib/supabase';

export const useBookStore = createLibraryStore({
  storage: createJSONStorage(() => AsyncStorage),
});

let sawSignedOutSession = false;

export const useAuthStore = createAuthStore(() => supabase, {
  onAccountChange: (userId) => {
    if (!userId) {
      sawSignedOutSession = true;
      useBookStore.getState().claimAccount(null);
      return;
    }
    const library = useBookStore.getState();
    if (!sawSignedOutSession && library.ownerUnassigned && !library.ownerId) {
      useBookStore.setState(bindRestoredLibrary(library, userId));
      return;
    }
    library.claimAccount(userId);
  },
});
