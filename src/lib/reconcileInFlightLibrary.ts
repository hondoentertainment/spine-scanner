import type { BookEntry, Shelf } from '../types.ts';

export interface LibrarySnapshot {
  books: BookEntry[];
  shelves: Shelf[];
}

/** A pull may finish after a new scan, edit or removal. Keep only the local
 * changes made since this request began, while admitting cloud-only copies. */
function rebaseRows<T extends { id: string }>(before: T[], current: T[], pulled: T[]): T[] {
  if (before === current) return pulled;
  const beforeById = new Map(before.map((row) => [row.id, row]));
  const currentById = new Map(current.map((row) => [row.id, row]));
  const output = new Map(pulled.map((row) => [row.id, row]));
  for (const row of before) if (!currentById.has(row.id)) output.delete(row.id);
  for (const row of current) {
    const original = beforeById.get(row.id);
    if (original !== row) {
      // For an existing row, overlay just the fields changed on this device
      // after the request. This preserves fields received from the cloud.
      const next = output.get(row.id);
      if (!original || !next) output.set(row.id, row);
      else {
        const patch = Object.fromEntries(Object.keys(row).filter((key) => !Object.is(row[key as keyof T], original[key as keyof T]))
          .map((key) => [key, row[key as keyof T]]));
        output.set(row.id, { ...next, ...patch });
      }
    }
  }
  return [...output.values()];
}

export function reconcileInFlightLibrary(before: LibrarySnapshot, current: LibrarySnapshot, pulled: LibrarySnapshot) {
  const changedDuringSync = before.books !== current.books || before.shelves !== current.shelves;
  return {
    books: rebaseRows(before.books, current.books, pulled.books),
    shelves: rebaseRows(before.shelves, current.shelves, pulled.shelves),
    changedDuringSync,
  };
}
