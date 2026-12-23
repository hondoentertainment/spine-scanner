import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, ShieldOff } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import {
  createShareLink,
  fetchActiveShare,
  revokeShareLink,
  shareDirectoryAvailable,
  ShareRequestError,
} from '../sharing/shareClient.ts';
import { applyShareHideChange } from '../sharing/shareHide.ts';
import { toPublicBooks, type ShareTargetKind } from '../sharing/publicShare.ts';
import type { BookEntry, Shelf } from '../types.ts';
import type { WantedBook } from '../want/wantList.ts';
import HideFromShareSwitch from './HideFromShareSwitch.tsx';
import s from './share.module.css';

type ShareLinkPanelProps = {
  target: ShareTargetKind;
  title: string;
  books?: Array<{ title: string; author: string; coverImg: string; hideFromShare?: boolean }>;
  shelfId?: string | null;
  shelf?: Shelf;
  ownedBooks?: BookEntry[];
  wanted?: WantedBook[];
};

export default function ShareLinkPanel({
  target,
  title,
  books = [],
  shelfId = null,
  shelf,
  ownedBooks,
  wanted,
}: ShareLinkPanelProps) {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const liveOwned = useBookStore((state) => state.books);
  const liveWanted = useWantStore((state) => state.items);
  const [link, setLink] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');

  const shareItems = useMemo(() => {
    if (target === 'want_to_read') {
      const source = liveWanted.length > 0 ? liveWanted : (wanted ?? []);
      return source.map((item) => ({
        id: item.id,
        title: item.title,
        author: item.author,
        hideFromShare: item.hideFromShare === true,
        kind: 'want' as const,
        book: item,
      }));
    }
    const source = (ownedBooks ?? []).map((book) => liveOwned.find((entry) => entry.id === book.id) ?? book);
    return source.map((book) => ({
      id: book.id,
      title: book.title,
      author: book.author,
      hideFromShare: book.hideFromShare === true,
      kind: 'owned' as const,
      book,
    }));
  }, [liveOwned, liveWanted, ownedBooks, target, wanted]);

  const publicBooks = useMemo(() => {
    if (shareItems.length > 0) return toPublicBooks(shareItems.map((item) => item.book));
    return toPublicBooks(books);
  }, [books, shareItems]);

  useEffect(() => {
    if (!userId || !shareDirectoryAvailable()) return undefined;
    let cancelled = false;
    void fetchActiveShare({
      userId,
      target,
      shelfId: target === 'shelf' ? shelfId : null,
    }).then((active) => {
      if (cancelled || !active) return;
      setSlug(active.slug);
      setLink(active.url);
    }).catch((cause: unknown) => {
      if (cancelled) return;
      setError(cause instanceof ShareRequestError ? cause.message : 'Could not load the share link.');
    });
    return () => {
      cancelled = true;
    };
  }, [shelfId, target, userId]);

  const create = async () => {
    if (!userId) return;
    setBusy(true);
    setError('');
    try {
      const created = await createShareLink({
        userId,
        target,
        shelfId,
        title,
        books: publicBooks,
        shelf,
        ownedBooks: shareItems.filter((item) => item.kind === 'owned').map((item) => item.book as BookEntry),
        wanted: shareItems.filter((item) => item.kind === 'want').map((item) => item.book as WantedBook),
      });
      setSlug(created.slug);
      setLink(created.url);
      setNotice('Public link ready. Hidden books stay off the page. Visible books show covers, titles, and authors.');
    } catch (cause) {
      setError(cause instanceof ShareRequestError ? cause.message : 'Could not create a share link.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!userId || !slug) return;
    setBusy(true);
    setError('');
    try {
      await revokeShareLink(userId, slug);
      setLink(null);
      setSlug(null);
      setCopied(false);
      setNotice('Link revoked. The public page no longer shows these books.');
    } catch (cause) {
      setError(cause instanceof ShareRequestError ? cause.message : 'Could not revoke the link.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
      setError('Could not copy the link. Select it and copy it yourself.');
    }
  };

  const toggleHide = async (item: (typeof shareItems)[number], hidden: boolean) => {
    setError('');
    const result = item.kind === 'owned'
      ? await applyShareHideChange({ hidden, ownedBook: item.book as BookEntry })
      : await applyShareHideChange({ hidden, wanted: item.book as WantedBook });
    if (result.revoked) {
      setLink(null);
      setSlug(null);
      setCopied(false);
    }
    if (result.message) setNotice(result.message);
    else setNotice(hidden ? `${item.title} is hidden from shared links.` : `${item.title} is visible on shared links.`);
  };

  return (
    <section className={`glass ${s.panel}`} aria-label={`Share ${title}`}>
      <h2 className={s.bookTitle}>Share {title}</h2>
      <p className={s.note}>
        A read-only link for anyone with the address. Hidden books stay off the public page. Visible books show covers, titles, and authors. You can turn the link off.
      </p>
      <p className={s.live} role="status">{notice}</p>
      {!userId && (
        <p className={s.note}>
          <Link to="/profile">Sign in</Link> to create a public link.
        </p>
      )}
      {userId && !shareDirectoryAvailable() && (
        <p className={s.note}>Cloud sync is not set up on this copy, so a public link cannot be created.</p>
      )}
      {shareItems.length > 0 && (
        <ul className={s.hideList} aria-label={`Books on ${title}`}>
          {shareItems.map((item) => (
            <li key={item.id} className={s.hideRow}>
              <div className={s.hideMeta}>
                <h3 className={s.bookTitle}>{item.title}</h3>
                <p className={s.author}>{item.author}</p>
              </div>
              <HideFromShareSwitch
                title={item.title}
                hidden={item.hideFromShare}
                disabled={busy}
                onChange={(hidden) => void toggleHide(item, hidden)}
              />
            </li>
          ))}
        </ul>
      )}
      {userId && shareDirectoryAvailable() && !link && (
        <button type="button" className={s.primary} onClick={() => void create()} disabled={busy}>
          <Link2 size={18} aria-hidden />
          {busy ? 'Creating link…' : 'Create public link'}
        </button>
      )}
      {link && (
        <div className={s.shareRow}>
          <input className={s.url} readOnly value={link} aria-label="Share link" />
          <button type="button" className={s.secondary} onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <button type="button" className={`${s.primary} ${s.danger}`} onClick={() => void revoke()} disabled={busy}>
            <ShieldOff size={18} aria-hidden />
            Revoke link
          </button>
        </div>
      )}
      {error && <p className={s.note} role="alert">{error}</p>}
    </section>
  );
}
