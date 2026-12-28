export const LOCATE_ON_SHELF_PARAM = 'locate';
export const LOCATE_HIGHLIGHT_MS = 2400;

export function locateOnShelfPath(bookId: string): string {
  return `/library?${LOCATE_ON_SHELF_PARAM}=${encodeURIComponent(bookId)}`;
}

export function readLocateBookId(search: string | URLSearchParams): string | null {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const value = params.get(LOCATE_ON_SHELF_PARAM)?.trim() ?? '';
  return value || null;
}
