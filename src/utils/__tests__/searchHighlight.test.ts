import { describe, expect, it } from 'vitest';
import { firstHighlightSnippet, highlightSearchParts, searchSnippet } from '../searchHighlight';

describe('highlightSearchParts', () => {
  it('marks every case-insensitive match and keeps the original letters', () => {
    expect(highlightSearchParts('The Spice must flow with more spice', 'spice')).toEqual([
      { text: 'The ', match: false },
      { text: 'Spice', match: true },
      { text: ' must flow with more ', match: false },
      { text: 'spice', match: true },
    ]);
  });

  it('returns the whole string when nothing matches', () => {
    expect(highlightSearchParts('Kindred', 'dune')).toEqual([{ text: 'Kindred', match: false }]);
    expect(highlightSearchParts('Kindred', '   ')).toEqual([{ text: 'Kindred', match: false }]);
    expect(highlightSearchParts('', 'spice')).toEqual([]);
  });

  it('treats punctuation in the query as literal text', () => {
    expect(highlightSearchParts('Learn C++ today', 'c++')).toEqual([
      { text: 'Learn ', match: false },
      { text: 'C++', match: true },
      { text: ' today', match: false },
    ]);
  });
});

describe('searchSnippet', () => {
  const note = 'I keep coming back to the plantation chapters because the time travel makes the history feel present and unfinished.';

  it('keeps a short window around the match and preserves its case', () => {
    const snippet = searchSnippet(note, 'PLANTATION', 24);
    expect(snippet).toBeTruthy();
    expect(snippet).toBe('…keep coming back to the plantation chapters because the time…');
  });

  it('omits the leading ellipsis when the match is at the start', () => {
    expect(searchSnippet('Spice opens the book and then the desert takes over for a very long time.', 'spice', 20))
      .toBe('Spice opens the book and then…');
  });

  it('returns null when the field does not contain the query', () => {
    expect(searchSnippet('A quiet house.', 'orchids')).toBeNull();
  });

  it('uses the first highlight that contains the query', () => {
    expect(firstHighlightSnippet([
      'Fear is the mind-killer',
      'The spice must flow across the desert and out past the horizon of the known stars tonight.',
    ], 'spice', 18)).toContain('spice');
    expect(firstHighlightSnippet(['Fear is the mind-killer'], 'spice')).toBeNull();
    expect(firstHighlightSnippet(undefined, 'spice')).toBeNull();
  });
});
