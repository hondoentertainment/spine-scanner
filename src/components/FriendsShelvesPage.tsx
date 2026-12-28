import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { RefreshCw, Users } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import { useFollowedShelves } from '../hooks/useFollowedShelves.ts';
import { formatRelativeTime } from '../utils/formatRelativeTime.ts';
import { pluralize } from '../utils/plural.ts';
import BookCover from './BookCover.tsx';
import AskToBorrowPanel from './AskToBorrowPanel.tsx';
import {
  FollowShareError,
  filterFollowedBooks,
  followShareLink,
  isBookInCommon,
  refreshFollowedShelf,
  unfollowShareLink,
  type FollowedBook,
  type FollowedBookFilter,
  type FollowedShelf,
} from '../sharing/followedShelves.ts';
import s from './friendsShelves.module.css';
import shareStyles from './share.module.css';

type SaveState = 'idle' | 'saved' | 'owned';

function bookKey(book: { title: string; author: string }): string {
  return `${book.title.trim().toLowerCase()}|${book.author.trim().toLowerCase()}`;
}

function shelfBookKey(books: FollowedBook[], book: FollowedBook): string {
  return `${books.indexOf(book)}|${book.isbn ?? ''}|${book.title}|${book.author}|${book.coverImg}`;
}

function lastSyncedCopy(shelf: FollowedShelf): string {
  if (!shelf.lastSyncedAt) return 'Not synced yet';
  const relative = formatRelativeTime(shelf.lastSyncedAt);
  return relative ? `Last synced ${relative}` : 'Last synced just now';
}

export default function FriendsShelvesPage() {
  const { slug } = useParams();
  if (slug) return <FriendShelfDetail slug={slug} />;
  return <FriendsShelfList />;
}

function FriendsShelfList() {
  const navigate = useNavigate();
  const { shelves, borrowRequests } = useFollowedShelves();
  const [link, setLink] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const follow = async () => {
    setBusy(true);
    setMessage('');
    try {
      const shelf = await followShareLink(link, label);
      setLink('');
      setLabel('');
      setMessage(`Following ${shelf.label}.`);
      navigate(`/friends/${shelf.slug}`);
    } catch (cause) {
      setMessage(cause instanceof FollowShareError ? cause.message : 'Could not follow that share link.');
    } finally {
      setBusy(false);
    }
  };

  const refresh = async (shelf: FollowedShelf) => {
    setRefreshing(shelf.slug);
    setMessage('');
    try {
      const next = await refreshFollowedShelf(shelf.slug);
      setMessage(next.unavailable
        ? `${next.label}'s link is no longer available. The last saved list is still here.`
        : `Refreshed ${next.label}.`);
    } catch (cause) {
      setMessage(cause instanceof FollowShareError ? cause.message : 'Could not refresh that shelf.');
    } finally {
      setRefreshing(null);
    }
  };

  return (
    <div className={s.wrap} data-testid="friends-shelves">
      <header className={`glass ${s.hero}`}>
        <span className={s.eyebrow}>
          <Users size={14} aria-hidden />
          Shared shelves
        </span>
        <h1 className={s.title}>Friends</h1>
        <p className={s.lede}>
          Follow a public Spine Scanner share link. The list stays on this device, and Refresh pulls the latest public books.
        </p>
      </header>

      <form
        className={`glass ${s.panel} ${s.form}`}
        onSubmit={(event) => {
          event.preventDefault();
          void follow();
        }}
      >
        <label className={s.live} htmlFor="friend-share-link">Share link or slug</label>
        <input
          id="friend-share-link"
          value={link}
          onChange={(event) => setLink(event.target.value)}
          placeholder="https://…/s/… or share code"
          aria-label="Share link or slug"
          autoComplete="off"
        />
        <label className={s.live} htmlFor="friend-share-label">Friend name</label>
        <input
          id="friend-share-label"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="Friend name"
          aria-label="Friend name"
        />
        <button type="submit" className={s.primary} disabled={busy}>
          {busy ? 'Following…' : 'Follow shelf'}
        </button>
      </form>

      {message && <p className={s.note} role="status">{message}</p>}

      {shelves.length === 0 ? (
        <p className={`glass ${s.panel} ${s.empty}`}>
          No followed shelves yet. Open a friend&apos;s share link and tap Follow shelf, or paste it above.
        </p>
      ) : (
        <ul className={s.list} aria-label="Followed shelves">
          {shelves.map((shelf) => (
            <li key={shelf.slug} className={`glass ${s.card}`}>
              <div className={s.body}>
                <h2 className={s.bookTitle}>{shelf.label}</h2>
                <p className={s.author}>{shelf.shareTitle}</p>
                <p className={s.meta}>
                  {pluralize(shelf.books.length, 'book')}
                  {' · '}
                  {lastSyncedCopy(shelf)}
                  {shelf.unavailable ? ' · Link unavailable' : ''}
                </p>
              </div>
              <div className={s.actions}>
                <button type="button" className={s.primary} onClick={() => navigate(`/friends/${shelf.slug}`)}>
                  Open {shelf.label}
                </button>
                <button
                  type="button"
                  className={s.secondary}
                  onClick={() => void refresh(shelf)}
                  disabled={refreshing === shelf.slug}
                  aria-label={`Refresh ${shelf.label}`}
                >
                  <RefreshCw size={16} aria-hidden />
                  {refreshing === shelf.slug ? 'Refreshing…' : 'Refresh'}
                </button>
                <button
                  type="button"
                  className={s.secondary}
                  onClick={() => {
                    unfollowShareLink(shelf.slug);
                    setMessage(`Unfollowed ${shelf.label}.`);
                  }}
                  aria-label={`Unfollow ${shelf.label}`}
                >
                  Unfollow
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {borrowRequests.length > 0 && (
        <section className={`glass ${s.panel}`} aria-labelledby="borrow-requests-heading">
          <h2 id="borrow-requests-heading" className={s.bookTitle}>Asked to borrow</h2>
          <ul className={s.list} aria-label="Borrow requests">
            {borrowRequests.map((request) => (
              <li key={request.id}>
                <p className={s.bookTitle}>{request.title}</p>
                <p className={s.author}>
                  {request.author}
                  {' · '}
                  {request.friendLabel}
                  {' · '}
                  {request.status === 'borrowed' ? 'Borrowed' : 'Requested'}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function FriendShelfDetail({ slug }: { slug: string }) {
  const navigate = useNavigate();
  const { shelves } = useFollowedShelves();
  const shelf = shelves.find((entry) => entry.slug === slug) ?? null;
  const books = useBookStore((state) => state.books);
  const wanted = useWantStore((state) => state.items);
  const addWanted = useWantStore((state) => state.addWanted);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FollowedBookFilter>('all');
  const [savedKeys, setSavedKeys] = useState<Record<string, SaveState>>({});
  const [borrowKey, setBorrowKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');

  const library = useMemo(
    () => books.map((book) => ({ title: book.title, author: book.author, isbn: book.isbn })),
    [books],
  );

  const visible = useMemo(
    () => (shelf ? filterFollowedBooks(shelf.books, { query, filter, library }) : []),
    [shelf, query, filter, library],
  );

  const inCommonCount = shelf ? shelf.books.filter((book) => isBookInCommon(book, library)).length : 0;

  const saveStateFor = (book: FollowedBook): SaveState => {
    const key = bookKey(book);
    if (savedKeys[key]) return savedKeys[key];
    if (isBookInCommon(book, library)) return 'owned';
    if (wanted.some((entry) => bookKey(entry) === key)) return 'saved';
    return 'idle';
  };

  const saveBook = (book: FollowedBook) => {
    const status = addWanted({
      title: book.title,
      author: book.author,
      coverImg: book.coverImg,
      isbn: book.isbn,
      source: 'search',
    }, library);
    const next: SaveState = status === 'owned' ? 'owned' : status === 'invalid' ? 'idle' : 'saved';
    setSavedKeys((current) => ({ ...current, [bookKey(book)]: next }));
  };

  const refresh = async () => {
    if (!shelf) return;
    setRefreshing(true);
    setMessage('');
    try {
      const next = await refreshFollowedShelf(shelf.slug);
      setMessage(next.unavailable
        ? 'This link is no longer available. The last saved list is still here.'
        : 'Shelf refreshed.');
    } catch (cause) {
      setMessage(cause instanceof FollowShareError ? cause.message : 'Could not refresh this shelf.');
    } finally {
      setRefreshing(false);
    }
  };

  if (!shelf) {
    return (
      <div className={s.wrap} data-testid="friend-shelf">
        <header className={`glass ${s.hero}`}>
          <h1 className={s.title}>Shelf not followed</h1>
          <p className={s.lede}>Follow this share link from Friends, or open the public page.</p>
        </header>
        <div className={s.actions}>
          <Link className={s.primary} to="/friends">Back to Friends</Link>
          <Link className={s.secondary} to={`/s/${slug}`}>Open public share</Link>
        </div>
      </div>
    );
  }

  return (
    <div className={s.wrap} data-testid="friend-shelf">
      <button type="button" className={`${s.secondary} ${s.back}`} onClick={() => navigate('/friends')}>
        Back to Friends
      </button>
      <header className={`glass ${s.hero}`}>
        <span className={s.eyebrow}>
          <Users size={14} aria-hidden />
          {shelf.shareTitle}
        </span>
        <h1 className={s.title}>{shelf.label}</h1>
        <p className={s.lede}>
          {pluralize(shelf.books.length, 'book')}
          {' · '}
          {pluralize(inCommonCount, 'book')} in common
          {' · '}
          {lastSyncedCopy(shelf)}
        </p>
        {shelf.unavailable && (
          <p className={s.note}>This link is no longer available. You can still browse the last saved list.</p>
        )}
      </header>

      <div className={`glass ${s.panel} ${s.toolbar}`}>
        <label className={s.live} htmlFor="friend-shelf-search">Search this shelf</label>
        <input
          id="friend-shelf-search"
          className={s.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search title or author"
          aria-label="Search this shelf"
        />
        <div className={s.filters} role="group" aria-label="Shelf filters">
          {([
            ['all', 'All'],
            ['in-common', 'In common'],
            ['not-owned', 'Not in library'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`${s.filterBtn} ${filter === value ? s.filterBtnActive : ''}`}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={s.toolbarActions}>
          <button
            type="button"
            className={s.secondary}
            onClick={() => void refresh()}
            disabled={refreshing}
            aria-label={`Refresh ${shelf.label}`}
          >
            <RefreshCw size={16} aria-hidden />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className={s.secondary}
            onClick={() => {
              unfollowShareLink(shelf.slug);
              navigate('/friends');
            }}
          >
            Unfollow
          </button>
        </div>
      </div>

      {message && <p className={s.note} role="status">{message}</p>}

      {visible.length === 0 ? (
        <p className={`glass ${s.panel} ${s.empty}`}>
          {shelf.books.length === 0 ? 'Nothing is on this list yet.' : 'No books match that search or filter.'}
        </p>
      ) : (
        <ul className={s.list} aria-label={`${shelf.label}'s books`}>
          {visible.map((book) => {
            const key = shelfBookKey(shelf.books, book);
            const state = saveStateFor(book);
            const common = isBookInCommon(book, library);
            const saveLabel = state === 'saved' ? 'Saved ✓' : state === 'owned' ? 'In library' : 'Want to Read';
            return (
              <li key={key} className={`glass ${s.card}`}>
                <BookCover coverImg={book.coverImg} title={book.title} author={book.author} alt="" className={s.cover} />
                <div className={s.body}>
                  <h2 className={s.bookTitle}>{book.title}</h2>
                  <p className={s.author}>{book.author}</p>
                  {common && <span className={s.badge} data-testid="in-common-badge">In common</span>}
                  <div className={s.actions}>
                    <button
                      type="button"
                      className={s.primary}
                      disabled={state !== 'idle'}
                      onClick={() => saveBook(book)}
                    >
                      {saveLabel}
                    </button>
                    <button
                      type="button"
                      className={s.secondary}
                      aria-expanded={borrowKey === key}
                      onClick={() => setBorrowKey((current) => (current === key ? null : key))}
                    >
                      Ask to borrow
                    </button>
                  </div>
                  {borrowKey === key && (
                    <AskToBorrowPanel
                      slug={shelf.slug}
                      friendName={shelf.label}
                      title={book.title}
                      author={book.author}
                      onClose={() => setBorrowKey(null)}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {visible.some((book) => saveStateFor(book) !== 'idle') && (
        <Link className={`${shareStyles.secondary} ${shareStyles.cta}`} to="/want">Open Want to Read</Link>
      )}
    </div>
  );
}
