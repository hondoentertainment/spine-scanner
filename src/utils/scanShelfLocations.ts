import type { BookEntry } from '../types.ts';
import {
  cleanLocation,
  formatPhysicalLocation,
  hasPhysicalLocation,
  locationFilterChoices,
  normalizePhysicalLocation,
  type PhysicalLocation,
} from './physicalLocation.ts';

export interface ScanShelfLocationChoice extends PhysicalLocation {
  key: string;
  label: string;
}

export function locationChoiceKey(location: Partial<PhysicalLocation>): string {
  const normalized = normalizePhysicalLocation(location);
  return [
    normalized.locationRoom.toLowerCase(),
    normalized.locationCase.toLowerCase(),
    normalized.locationShelf.toLowerCase(),
  ].join('\0');
}

/** Unique room / case / shelf combinations already used in the library. */
export function uniqueShelfLocations(books: BookEntry[]): ScanShelfLocationChoice[] {
  const seen = new Map<string, ScanShelfLocationChoice>();
  for (const book of books) {
    if (!hasPhysicalLocation(book)) continue;
    const location = normalizePhysicalLocation(book);
    const key = locationChoiceKey(location);
    if (seen.has(key)) continue;
    seen.set(key, {
      ...location,
      key,
      label: formatPhysicalLocation(location),
    });
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, {
    numeric: true,
    sensitivity: 'base',
  }));
}

export function scanLocationFieldChoices(
  books: BookEntry[],
  field: 'locationRoom' | 'locationCase' | 'locationShelf',
  scope: { locationRoom?: string; locationCase?: string } = {},
): string[] {
  return locationFilterChoices(books, field, {
    locationRoom: scope.locationRoom ? scope.locationRoom : null,
    locationCase: scope.locationCase ? scope.locationCase : null,
  })
    .map((choice) => choice.value)
    .filter(Boolean);
}

export function stampPhysicalLocation<T extends Partial<PhysicalLocation>>(
  book: T,
  location: Partial<PhysicalLocation> | null | undefined,
): T {
  if (!location || !hasPhysicalLocation(location)) return book;
  return { ...book, ...normalizePhysicalLocation(location) };
}

export function locationsMatch(
  left: Partial<PhysicalLocation>,
  right: Partial<PhysicalLocation>,
): boolean {
  return locationChoiceKey(left) === locationChoiceKey(right);
}

export function trimmedScanLocation(location: Partial<PhysicalLocation>): PhysicalLocation {
  return {
    locationRoom: cleanLocation(location.locationRoom),
    locationCase: cleanLocation(location.locationCase),
    locationShelf: cleanLocation(location.locationShelf),
  };
}
