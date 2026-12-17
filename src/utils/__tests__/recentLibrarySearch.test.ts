import { beforeEach, describe, expect, it } from 'vitest';
import { clearRecentLibrarySearches, loadRecentLibrarySearches, rememberLibrarySearch } from '../recentLibrarySearch';

describe('recent library searches', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('remembers a search, ignores short text, and keeps the newest copy first', () => {
    expect(rememberLibrarySearch(' a ')).toEqual([]);
    expect(rememberLibrarySearch('Dune')).toEqual(['Dune']);
    expect(rememberLibrarySearch('kindred')).toEqual(['kindred', 'Dune']);
    expect(rememberLibrarySearch('DUNE')).toEqual(['DUNE', 'kindred']);
    expect(loadRecentLibrarySearches()).toEqual(['DUNE', 'kindred']);
  });

  it('drops stored values that are not text and clears the list', () => {
    localStorage.setItem('spine-recent-library-searches', JSON.stringify(['Dune', 4, '']));
    expect(loadRecentLibrarySearches()).toEqual(['Dune']);
    localStorage.setItem('spine-recent-library-searches', '{');
    expect(loadRecentLibrarySearches()).toEqual([]);
    rememberLibrarySearch('Piranesi');
    clearRecentLibrarySearches();
    expect(loadRecentLibrarySearches()).toEqual([]);
  });
});