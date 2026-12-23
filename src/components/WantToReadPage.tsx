import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookmarkPlus, Library, Search, Trash2 } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import { useBookLookup } from '../hooks/useBookLookup.ts';
import { isValidIsbn } from '../utils/isbnValidation.ts';
import BookCover from './BookCover.tsx';
import { searchBooksToWant } from '../want/searchWantedBooks.ts';
import { toLibraryBook } from '../want/wantList.ts';
import { toPublicBooks } from '../sharing/publicShare.ts';
import type { CatalogCandidate } from '../recommendations/types.ts';
import ShareLinkPanel from './ShareLinkPanel.tsx';
import HideFromShareSwitch from './HideFromShareSwitch.tsx';
import { applyShareHideChange } from '../sharing/shareHide.ts';
import s from './share.module.css';

export default function WantToReadPage() {
  const navigate = useNavigate();
  const books = useBookStore((state) => state.books);
  const addBook = useBookStore((state) => state.addBook);
  const items = useWantStore((state) => state.items);
  const addWanted = useWantStore((state) => state.addWanted);
  const removeWanted = useWantStore((state) => state.removeWanted);
  const lookup = useBookLookup();
  const [query, setQuery] = useState('');
  const [isbn, setIsbn] = useState('');
  const [hits, setHits] = useState<CatalogCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState('');

  const library = books.map((book) => ({ title: book.title, author: book.author, isbn: book.isbn }));

  const explain = (status: 'added' | 'owned' | 'wanted' | 'invalid', title: string) => {
    if (status === 'added') setMessage(`Added ${title} to your want-to-read list.`);
    else if (status === 'owned') setMessage(`${title} is already in your library.`);
    else if (status === 'wanted') setMessage(`${title} is already on your want-to-read list.`);
    else setMessage('Enter a title and an author.');
  };

  const search = async () => {
    setSearching(true);
    setMessage('');
    try {
      const next = await searchBooksToWant(query);
      setHits(next);
      if (next.length === 0) setMessage(query.trim().length < 2 ? 'Type at least two letters.' : 'No matching books.');
    } finally {
      setSearching(false);
    }
  };

  const addHit = (hit: CatalogCandidate) => {
    const status = addWanted({
      title: hit.title,
      author: hit.author,
      isbn: hit.isbn,
      coverImg: hit.coverImg,
      pageCount: hit.pageCount,
      seriesName: hit.seriesName,
      source: 'search',
    }, library);
    explain(status, hit.title);
  };

  const addIsbn = async () => {
    const digits = isbn.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
    if (!isValidIsbn(digits)) {
      setMessage('Enter a valid ISBN-10 or ISBN-13.');
      return;
    }
    const found = await lookup.lookupByIsbn(digits);
    if (!found) {
      setMessage('No book found with this ISBN.');
      return;
    }
    const status = addWanted({
      title: found.title,
      author: found.authors[0] ?? '',
      isbn: found.isbn || digits,
      coverImg: found.thumbnail,
      pageCount: found.pageCount,
      source: 'isbn',
    }, library);
    explain(status, found.title);
    if (status === 'added') setIsbn('');
  };

  const move = (id: string) => {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    const owned = books.some((book) => book.isbn && item.isbn && book.isbn === item.isbn)
      || books.some((book) => book.title === item.title && book.author === item.author);
    removeWanted(id);
    if (owned) {
      setMessage(`${item.title} is already in your library.`);
      return;
    }
    addBook(toLibraryBook(item));
    setMessage(`Moved ${item.title} into your library.`);
  };

  return (
    <div className={s.wrap}>
      <header className={`glass ${s.hero}`}>
        <span className={s.eyebrow}>
          <BookmarkPlus size={14} aria-hidden />
          Not on your shelves yet
        </span>
        <h1 className={s.title}>Want to read</h1>
        <p className={s.lede}>
          Books you don&apos;t own yet. Search, type an ISBN, or add one from shelf recommendations. When you get a copy, move it into your library.
        </p>
      </header>

      <div className={s.forms}>
        <form
          className={`glass ${s.panel} ${s.form}`}
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <label className={s.live} htmlFor="want-search">Search by title</label>
          <input
            id="want-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by title"
            aria-label="Search by title"
          />
          <button type="submit" className={s.primary} disabled={searching}>
            <Search size={18} aria-hidden />
            {searching ? 'Searching…' : 'Search books'}
          </button>
        </form>
        <form
          className={`glass ${s.panel} ${s.form}`}
          onSubmit={(event) => {
            event.preventDefault();
            void addIsbn();
          }}
        >
          <label className={s.live} htmlFor="want-isbn">ISBN</label>
          <input
            id="want-isbn"
            value={isbn}
            onChange={(event) => setIsbn(event.target.value)}
            placeholder="ISBN"
            aria-label="ISBN"
            inputMode="numeric"
            autoComplete="off"
          />
          <button type="submit" className={s.secondary} disabled={lookup.loading}>
            {lookup.loading ? 'Looking up…' : 'Add ISBN'}
          </button>
        </form>
      </div>

      {message && <p className={s.note} role="status">{message}</p>}

      {hits.length > 0 && (
        <ul className={s.results} aria-label="Search results">
          {hits.map((hit) => (
            <li key={`${hit.source}-${hit.isbn || hit.title}`} className={`glass ${s.result}`}>
              <BookCover coverImg={hit.coverImg} title={hit.title} author={hit.author} alt="" className={s.cover} />
              <div className={s.body}>
                <h2 className={s.bookTitle}>{hit.title}</h2>
                <p className={s.author}>{hit.author}</p>
              </div>
              <button type="button" className={s.primary} onClick={() => addHit(hit)}>
                Add {hit.title}
              </button>
            </li>
          ))}
        </ul>
      )}

      {items.length === 0 ? (
        <p className={`glass ${s.panel} ${s.empty}`}>Your want-to-read list is empty.</p>
      ) : (
        <ul className={s.list} aria-label="Want to read">
          {items.map((item) => (
            <li key={item.id} className={`glass ${s.card}`}>
              <BookCover coverImg={item.coverImg} title={item.title} author={item.author} alt="" className={s.cover} />
              <div className={s.body}>
                <h2 className={s.bookTitle}>{item.title}</h2>
                <p className={s.author}>{item.author}</p>
              </div>
              <div className={s.actions}>
                <HideFromShareSwitch
                  title={item.title}
                  hidden={item.hideFromShare === true}
                  onChange={(hidden) => {
                    void applyShareHideChange({ hidden, wanted: item }).then((result) => {
                      if (result.message) setMessage(result.message);
                    });
                  }}
                />
                <button type="button" className={s.primary} onClick={() => move(item.id)}>
                  <Library size={18} aria-hidden />
                  Move {item.title} into your library
                </button>
                <button type="button" className={s.secondary} onClick={() => removeWanted(item.id)} aria-label={`Remove ${item.title} from your want-to-read list`}>
                  <Trash2 size={18} aria-hidden />
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ShareLinkPanel
        target="want_to_read"
        title="Want to read"
        books={toPublicBooks(items)}
        wanted={items}
      />

      <button type="button" className={s.linkButton} onClick={() => navigate('/recommendations')}>
        See shelf recommendations
      </button>
    </div>
  );
}
