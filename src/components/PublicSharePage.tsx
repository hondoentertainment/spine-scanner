import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { upsertMetaTag } from '../app/documentHead.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import { getBookCoverSrc, hasRealCover } from '../utils/bookPresentation.ts';
import {
  buildSharePreview,
  defaultShareImage,
  isShareSlug,
  shareOgImageUrl,
  sharePageUrl,
  type PublicBook,
  type PublicShareResult,
} from '../sharing/publicShare.ts';
import { fetchPublicShare } from '../sharing/shareClient.ts';
import {
  FollowShareError,
  followShareLink,
  isBookInCommon,
  findFollowedShelf,
  isFollowingShare,
  unfollowShareLink,
} from '../sharing/followedShelves.ts';
import { useFollowedShelves } from '../hooks/useFollowedShelves.ts';
import AskToBorrowPanel from './AskToBorrowPanel.tsx';
import s from './share.module.css';

type ShareView = 'grid' | 'list';
type SaveState = 'idle' | 'saved' | 'owned';

function bookKey(book: { title: string; author: string }): string {
  return `${book.title.trim().toLowerCase()}|${book.author.trim().toLowerCase()}`;
}

function readFollowedLabel(slug: string): string {
  return findFollowedShelf(slug)?.label ?? '';
}

function shareBookKey(book: { title: string; author: string; isbn?: string; coverImg?: string }, index: number): string {
  return `${index}|${book.isbn ?? ''}|${book.title}|${book.author}|${book.coverImg ?? ''}`;
}

function previewImageFor(slug: string, found: boolean): string | undefined {
  if (!found || !isShareSlug(slug)) return undefined;
  if ((import.meta.env.BASE_URL ?? '/') !== '/') return undefined;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  if (!origin) return undefined;
  return shareOgImageUrl(slug, origin);
}

function CoverArt({ book, large }: { book: PublicBook; large: boolean }) {
  if (hasRealCover(book.coverImg)) {
    return <img src={getBookCoverSrc(book.coverImg)} alt="" className={large ? s.gridCover : s.cover} />;
  }
  return (
    <span className={large ? s.gridFallback : s.fallbackCover} aria-hidden>
      <strong>{book.title}</strong>
      <em>{book.author}</em>
    </span>
  );
}

export default function PublicSharePage() {
  const { slug = '' } = useParams();
  const [result, setResult] = useState<PublicShareResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<ShareView>('grid');
  const [savedKeys, setSavedKeys] = useState<Record<string, SaveState>>({});
  const [followLabel, setFollowLabel] = useState('');
  const [followMessage, setFollowMessage] = useState('');
  const [borrowKey, setBorrowKey] = useState<string | null>(null);
  const books = useBookStore((state) => state.books);
  const wanted = useWantStore((state) => state.items);
  const addWanted = useWantStore((state) => state.addWanted);
  const followed = useFollowedShelves();

  const library = useMemo(
    () => books.map((book) => ({ title: book.title, author: book.author, isbn: book.isbn })),
    [books],
  );

  const followedShelf = followed.shelves.find((shelf) => shelf.slug === slug) ?? null;
  const following = Boolean(followedShelf) || isFollowingShare(slug);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setFailed(false);
    setSavedKeys({});
    setFollowMessage('');
    setBorrowKey(null);
    void fetchPublicShare(slug).then((next) => {
      if (!cancelled) {
        setResult(next);
        if (next.found) {
          const saved = readFollowedLabel(slug);
          setFollowLabel(saved || next.title);
        }
      }
    }).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    if (followedShelf?.label) setFollowLabel(followedShelf.label);
  }, [followedShelf?.label]);

  useEffect(() => {
    const pageUrl = sharePageUrl(slug);
    const preview = buildSharePreview(
      result ?? { found: false },
      pageUrl,
      defaultShareImage(),
      previewImageFor(slug, Boolean(result?.found)),
    );
    document.title = preview.title;
    upsertMetaTag('property', 'og:title', preview.title);
    upsertMetaTag('property', 'og:description', preview.description);
    upsertMetaTag('property', 'og:url', preview.url);
    upsertMetaTag('property', 'og:image', preview.image);
    upsertMetaTag('property', 'og:site_name', 'Spine Scanner');
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', preview.title);
    upsertMetaTag('name', 'twitter:description', preview.description);
    upsertMetaTag('name', 'twitter:image', preview.image);
    upsertMetaTag('name', 'description', preview.description);
    upsertMetaTag('name', 'robots', 'noindex');
    return () => {
      upsertMetaTag('name', 'robots', 'index,follow');
    };
  }, [result, slug]);

  const heading = failed
    ? 'Could not load this link'
    : result?.found
      ? result.title
      : result
        ? 'This link is no longer available'
        : 'Loading shared books';
  const intro = result?.found
    ? 'Covers, titles, and authors. Notes, loans, and the rest of the library stay private.'
    : failed
      ? 'Check the address and try again.'
      : result
        ? 'The owner turned this link off, or it never existed.'
        : 'Loading the shared list.';

  const saveStateFor = (book: PublicBook): SaveState => {
    const key = bookKey(book);
    if (savedKeys[key]) return savedKeys[key];
    if (isBookInCommon(book, library)) return 'owned';
    const alreadyWanted = wanted.some((entry) => bookKey(entry) === key);
    if (alreadyWanted) return 'saved';
    return 'idle';
  };

  const saveBook = (book: PublicBook) => {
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

  const followShelf = async () => {
    if (!result?.found) return;
    setFollowMessage('');
    try {
      const shelf = await followShareLink(slug, followLabel || result.title, { cached: result });
      setFollowMessage(`Following ${shelf.label}.`);
    } catch (cause) {
      setFollowMessage(cause instanceof FollowShareError ? cause.message : 'Could not follow this shelf.');
    }
  };

  const showLibraryLink = result?.found && result.books.some((book) => saveStateFor(book) !== 'idle');
  const friendName = followedShelf?.label || followLabel.trim() || (result?.found ? result.title : 'Friend');

  return (
    <article className={s.publicPage} data-testid="public-share">
      <header className={`glass ${s.hero}`}>
        <h1 className={s.title}>{heading}</h1>
        <p className={s.lede}>{intro}</p>
      </header>
      {result?.found && (
        <form
          className={`glass ${s.panel} ${s.form}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (following) {
              unfollowShareLink(slug);
              setFollowMessage('Unfollowed this shelf.');
              return;
            }
            void followShelf();
          }}
        >
          <label className={s.live} htmlFor="follow-shelf-label">Friend name</label>
          <input
            id="follow-shelf-label"
            value={followLabel}
            onChange={(event) => setFollowLabel(event.target.value)}
            placeholder="Friend name"
            aria-label="Friend name"
            disabled={following}
          />
          <button type="submit" className={following ? s.secondary : s.primary}>
            {following ? 'Unfollow shelf' : 'Follow shelf'}
          </button>
          {following && (
            <Link className={`${s.secondary} ${s.cta}`} to={`/friends/${slug}`}>Open in Friends</Link>
          )}
        </form>
      )}
      {followMessage && <p className={s.note} role="status">{followMessage}</p>}
      {result?.found && result.books.length === 0 && (
        <p className={`glass ${s.panel} ${s.empty}`}>Nothing is on this list yet.</p>
      )}
      {result?.found && result.books.length > 0 && (
        <>
          <div className={s.viewToggle} role="group" aria-label="Shared list layout">
            <button
              type="button"
              className={`${s.viewBtn} ${view === 'grid' ? s.viewBtnActive : ''}`}
              aria-pressed={view === 'grid'}
              onClick={() => setView('grid')}
            >
              Cover grid
            </button>
            <button
              type="button"
              className={`${s.viewBtn} ${view === 'list' ? s.viewBtnActive : ''}`}
              aria-pressed={view === 'list'}
              onClick={() => setView('list')}
            >
              List
            </button>
          </div>
          <ul
            className={view === 'grid' ? s.grid : s.list}
            aria-label="Shared books"
            data-view={view}
          >
            {result.books.map((book, index) => {
              const state = saveStateFor(book);
              const key = shareBookKey(book, index);
              const label = state === 'saved' ? 'Saved ✓' : state === 'owned' ? 'In library' : 'Save to Want to Read';
              const common = isBookInCommon(book, library);
              return (
                <li key={key} className={`glass ${view === 'grid' ? s.gridCard : s.card}`}>
                  <CoverArt book={book} large={view === 'grid'} />
                  <div className={s.body}>
                    <h2 className={s.bookTitle}>{book.title}</h2>
                    <p className={s.author}>{book.author}</p>
                    {common && <p className={s.note}>In common</p>}
                    <button
                      type="button"
                      className={s.primary}
                      disabled={state !== 'idle'}
                      onClick={() => saveBook(book)}
                    >
                      {label}
                    </button>
                    <button
                      type="button"
                      className={s.secondary}
                      aria-expanded={borrowKey === key}
                      onClick={() => setBorrowKey((current) => (current === key ? null : key))}
                    >
                      Ask to borrow
                    </button>
                    {borrowKey === key && (
                      <AskToBorrowPanel
                        slug={slug}
                        friendName={friendName}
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
        </>
      )}
      <div className={s.publicActions}>
        {showLibraryLink && (
          <Link className={`${s.secondary} ${s.cta}`} to="/want">Open Want to Read</Link>
        )}
        <Link className={`${s.primary} ${s.cta}`} to="/home">Try Spine Scanner</Link>
      </div>
    </article>
  );
}
