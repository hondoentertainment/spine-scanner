import type { BookEntry } from '../types.ts';
import { countsTowardShelf, isDistinctiveSubject, normalizeSubject } from '../recommendations/rank.ts';
import { getBookCoverSrc, hasRealCover } from '../utils/bookPresentation.ts';
import { pluralize } from '../utils/plural.ts';

/** A shelf this small can sketch a persona, but the portrait is still forming. */
export const TINY_LIBRARY_LIMIT = 2;
export const PERSONA_COVER_LIMIT = 4;

export type ReadingPersonaKind = 'empty' | 'forming' | 'ready';

export interface ReadingPersona {
  kind: ReadingPersonaKind;
  /** Shareable label, such as "The Curious Humanist". */
  label: string;
  /** One or two sentences drawn from this shelf. */
  portrait: string;
  /** Distinctive subjects or shelf notes shown on the card. */
  traits: string[];
  bookCount: number;
  finishedCount: number;
  coverSrcs: string[];
  /** Extra line for an empty or tiny shelf. Empty when the portrait is ready. */
  note: string;
  shareable: boolean;
}

interface PersonaFamily {
  id: string;
  label: string;
  portrait: string;
  keywords: string[];
}

const FAMILIES: PersonaFamily[] = [
  {
    id: 'humanist',
    label: 'The Curious Humanist',
    portrait: 'Your shelf leans toward history, ideas, and the lives behind them.',
    keywords: [
      'philosophy', 'history', 'essays', 'essay', 'biography', 'memoir', 'ethics',
      'politics', 'political science', 'religion', 'classics', 'humanities',
      'anthropology', 'sociology', 'world history', 'ancient history', 'ideas',
    ],
  },
  {
    id: 'systems',
    label: 'The Systems Thinker',
    portrait: 'Your shelf keeps returning to how the world works, from science to machines.',
    keywords: [
      'science', 'physics', 'biology', 'chemistry', 'mathematics', 'technology',
      'computers', 'computer science', 'astronomy', 'medicine', 'engineering',
      'psychology', 'neuroscience', 'economics',
    ],
  },
  {
    id: 'worlds',
    label: 'The World Builder',
    portrait: 'Your shelf is stacked with invented worlds, futures, and long sagas.',
    keywords: [
      'science fiction', 'fantasy', 'speculative fiction', 'space opera',
      'magic', 'dystopia', 'epic fantasy', 'urban fantasy',
    ],
  },
  {
    id: 'night',
    label: 'The Night Reader',
    portrait: 'Your shelf prefers a locked room, a trail of clues, and a late chapter.',
    keywords: [
      'mystery', 'thriller', 'crime', 'detective', 'horror', 'suspense',
      'noir', 'espionage',
    ],
  },
  {
    id: 'close',
    label: 'The Close Reader',
    portrait: 'Your shelf favors novels that linger on character, voice, and the sentence.',
    keywords: [
      'literary fiction', 'literary', 'contemporary fiction', 'short stories',
    ],
  },
  {
    id: 'heart',
    label: 'The Heart Reader',
    portrait: 'Your shelf makes room for longing, devotion, and the turn of a relationship.',
    keywords: ['romance', 'love stories', 'romantic fiction'],
  },
  {
    id: 'verse',
    label: 'The Verse Keeper',
    portrait: 'Your shelf keeps a place for poems, plays, and language under pressure.',
    keywords: ['poetry', 'poems', 'drama', 'plays', 'theatre', 'theater'],
  },
  {
    id: 'maker',
    label: 'The Practical Maker',
    portrait: 'Your shelf is a workbench: food, craft, gardens, and things made by hand.',
    keywords: [
      'cooking', 'cookbooks', 'craft', 'crafts', 'gardening', 'diy',
      'how-to', 'home', 'recipes',
    ],
  },
  {
    id: 'builder',
    label: 'The Steady Builder',
    portrait: 'Your shelf is a toolkit for work, habits, and the next deliberate step.',
    keywords: [
      'self-help', 'self help', 'business', 'productivity', 'leadership',
      'personal development', 'management',
    ],
  },
  {
    id: 'story',
    label: 'The Story Companion',
    portrait: 'Your shelf keeps younger readers close, with books meant to be shared aloud.',
    keywords: [
      'juvenile', 'children', "children's", 'young adult', 'picture books',
      'middle grade',
    ],
  },
];

const KEYWORD_INDEX: Array<{ family: PersonaFamily; keyword: string }> = FAMILIES
  .flatMap((family) => family.keywords.map((keyword) => ({ family, keyword: normalizeSubject(keyword) })))
  .filter((entry) => entry.keyword.length >= 3)
  .sort((a, b) => b.keyword.length - a.keyword.length || a.keyword.localeCompare(b.keyword));

function shelfBooks(books: BookEntry[]): BookEntry[] {
  return books.filter(countsTowardShelf);
}

function bookWeight(book: BookEntry): number {
  if (book.status === 'read') return 3;
  if (book.status === 'reading') return 2;
  return 1;
}

function haystackHasKeyword(hay: string, keyword: string): boolean {
  if (!hay || !keyword) return false;
  if (keyword.includes(' ') || keyword.includes('-')) return hay.includes(keyword);
  return hay === keyword
    || hay.startsWith(`${keyword} `)
    || hay.endsWith(` ${keyword}`)
    || hay.includes(` ${keyword} `);
}

function familyForText(raw: string): PersonaFamily | null {
  const hay = normalizeSubject(raw);
  if (!hay) return null;
  for (const entry of KEYWORD_INDEX) {
    if (haystackHasKeyword(hay, entry.keyword)) return entry.family;
  }
  return null;
}

function textsForBook(book: BookEntry, subjects: string[], shelfNames: string[]): string[] {
  return [...subjects, book.title, book.author, book.seriesName ?? '', ...shelfNames];
}

function collectShelfNames(book: BookEntry, shelves: Array<{ id: string; name: string }>): string[] {
  if (!book.shelfIds?.length || shelves.length === 0) return [];
  const names: string[] = [];
  for (const shelf of shelves) {
    if (book.shelfIds.includes(shelf.id) && shelf.name.trim()) names.push(shelf.name);
  }
  return names;
}

function topTraits(counts: Map<string, number>, limit = 3): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([trait]) => trait);
}

function selectPersonaCovers(books: BookEntry[]): string[] {
  const newest = [...books].sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
  const real = newest.filter((book) => hasRealCover(book.coverImg)).slice(0, PERSONA_COVER_LIMIT);
  if (real.length > 0) return real.map((book) => book.coverImg.trim());
  return newest.slice(0, Math.min(3, newest.length)).map((book) => getBookCoverSrc(book.coverImg));
}

function seriesShare(books: BookEntry[]): number {
  if (books.length === 0) return 0;
  const named = books.filter((book) => (book.seriesName ?? '').trim().length >= 3);
  return named.length / books.length;
}

function emptyPersona(): ReadingPersona {
  return {
    kind: 'empty',
    label: 'The Open Shelf',
    portrait: 'This portrait starts with the first book you keep. Scan a spine, type an ISBN, or import a list.',
    traits: [],
    bookCount: 0,
    finishedCount: 0,
    coverSrcs: [],
    note: 'Add a few books and the card will take its shape from your shelf.',
    shareable: false,
  };
}

/**
 * A reading persona drawn from the books on this device.
 * Subject tags come from the same cache the recommendation engine fills.
 * Wishlist placeholders are left out. An empty or tiny shelf still gets a card.
 */
export function deriveReadingPersona(
  books: BookEntry[],
  subjectsById: Record<string, string[]> = {},
  shelves: Array<{ id: string; name: string }> = [],
): ReadingPersona {
  const catalog = shelfBooks(books);
  if (catalog.length === 0) return emptyPersona();

  const familyScores = new Map<string, number>();
  const traitCounts = new Map<string, number>();
  let taggedBooks = 0;

  for (const book of catalog) {
    const subjects = subjectsById[book.id] ?? [];
    const shelfNames = collectShelfNames(book, shelves);
    const matched = new Set<string>();
    let tagged = false;
    for (const raw of subjects) {
      const subject = normalizeSubject(raw);
      if (isDistinctiveSubject(subject)) {
        traitCounts.set(subject, (traitCounts.get(subject) ?? 0) + 1);
        tagged = true;
      }
      const family = familyForText(raw);
      if (family) matched.add(family.id);
    }
    if (tagged) taggedBooks += 1;
    for (const text of textsForBook(book, [], shelfNames)) {
      const family = familyForText(text);
      if (family) matched.add(family.id);
    }
    const weight = bookWeight(book);
    for (const id of matched) {
      familyScores.set(id, (familyScores.get(id) ?? 0) + weight);
    }
  }

  const ranked = [...familyScores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const best = ranked[0];
  const runnerUp = ranked[1];
  const finishedCount = catalog.filter((book) => book.status === 'read').length;
  const tiny = catalog.length <= TINY_LIBRARY_LIMIT;
  const seriesHeavy = catalog.length >= 4 && seriesShare(catalog) >= 0.5;
  const closeRace = Boolean(best && runnerUp && runnerUp[1] >= best[1] * 0.8 && best[1] >= 3);

  let label = 'The Shelf Keeper';
  let portrait = 'Your shelf is a mixed stack, kept close and still taking shape.';

  if (seriesHeavy && (!best || best[1] < 8)) {
    label = 'The Series Devotee';
    portrait = 'Your shelf follows sagas from volume to volume, waiting on the next book in line.';
  } else if (closeRace) {
    label = 'The Wide Reader';
    portrait = 'Your shelf refuses a single lane. Several kinds of books sit side by side.';
  } else if (best) {
    const family = FAMILIES.find((entry) => entry.id === best[0]);
    if (family) {
      label = family.label;
      portrait = family.portrait;
    }
  } else if (tiny) {
    label = 'The First Pages';
    portrait = 'A few books are enough to begin a portrait. The rest of the shelf will sharpen it.';
  }

  const traits = topTraits(traitCounts);
  if (traits.length === 0) {
    const authors = new Map<string, number>();
    for (const book of catalog) {
      const author = book.author.trim();
      if (author) authors.set(author, (authors.get(author) ?? 0) + 1);
    }
    traits.push(...topTraits(authors, 2));
  }

  const note = tiny
    ? 'This portrait will sharpen as more books join the shelf.'
    : taggedBooks === 0
      ? 'Subject tags fill in after Spine Scanner looks up the books on this device.'
      : '';

  return {
    kind: tiny ? 'forming' : 'ready',
    label,
    portrait,
    traits,
    bookCount: catalog.length,
    finishedCount,
    coverSrcs: selectPersonaCovers(catalog),
    note,
    shareable: true,
  };
}

export function personaShareDetails(persona: Pick<ReadingPersona, 'label' | 'bookCount'>): {
  title: string;
  text: string;
  filename: string;
} {
  return {
    title: persona.label,
    text: `${persona.label} · ${pluralize(persona.bookCount, 'book')} on this shelf`,
    filename: 'reading-persona.png',
  };
}
