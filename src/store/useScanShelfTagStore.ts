import { create } from 'zustand';
import type { BookEntry } from '../types.ts';
import { hasPhysicalLocation, normalizePhysicalLocation, type PhysicalLocation } from '../utils/physicalLocation.ts';
import { stampPhysicalLocation, trimmedScanLocation } from '../utils/scanShelfLocations.ts';
import { useBookStore } from './useBookStore.ts';

const EMPTY_LOCATION: PhysicalLocation = {
  locationRoom: '',
  locationCase: '',
  locationShelf: '',
};

interface ScanShelfTagStore {
  location: PhysicalLocation;
  lastBatchIds: string[];
  scanSession: number;
  setLocation: (location: Partial<PhysicalLocation>) => void;
  clearLocation: () => void;
  rememberBatch: (ids: string[], mode?: 'append' | 'replace', session?: number) => void;
  forgetBook: (id: string) => void;
  clearLastBatch: () => void;
  applyToLastBatch: (location?: Partial<PhysicalLocation>) => number;
}

export const useScanShelfTagStore = create<ScanShelfTagStore>((set, get) => ({
  location: { ...EMPTY_LOCATION },
  lastBatchIds: [],
  scanSession: 0,
  setLocation: (location) => set({ location: trimmedScanLocation(location) }),
  clearLocation: () => set({ location: { ...EMPTY_LOCATION } }),
  rememberBatch: (ids, mode = 'append', session) => set((state) => {
    if (session !== undefined && session !== state.scanSession) return state;
    const next = ids.filter(Boolean);
    if (mode === 'replace') return { lastBatchIds: [...new Set(next)] };
    return { lastBatchIds: [...new Set([...state.lastBatchIds, ...next])] };
  }),
  forgetBook: (id) => set((state) => ({
    lastBatchIds: state.lastBatchIds.filter((bookId) => bookId !== id),
  })),
  clearLastBatch: () => set((state) => ({
    lastBatchIds: [],
    scanSession: state.scanSession + 1,
  })),
  applyToLastBatch: (location) => {
    const ids = get().lastBatchIds;
    const next = trimmedScanLocation(location ?? get().location);
    if (ids.length === 0 || !hasPhysicalLocation(next)) return 0;
    useBookStore.getState().bulkAssignLocation(ids, next);
    return ids.length;
  },
}));

export function activeScanShelfLocation(): PhysicalLocation | null {
  const location = normalizePhysicalLocation(useScanShelfTagStore.getState().location);
  return hasPhysicalLocation(location) ? location : null;
}

export function withActiveScanShelfLocation<T extends BookEntry>(book: T): T {
  return stampPhysicalLocation(book, activeScanShelfLocation());
}

export function resetScanShelfTagStore(): void {
  useScanShelfTagStore.setState({
    location: { ...EMPTY_LOCATION },
    lastBatchIds: [],
    scanSession: 0,
  });
}
