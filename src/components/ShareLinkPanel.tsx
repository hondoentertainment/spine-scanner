import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, ShieldOff } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore.ts';
import {
  createShareLink,
  fetchActiveShare,
  revokeShareLink,
  shareDirectoryAvailable,
  ShareRequestError,
} from '../sharing/shareClient.ts';
import type { PublicBook, ShareTargetKind } from '../sharing/publicShare.ts';
import type { BookEntry, Shelf } from '../types.ts';
import type { WantedBook } from '../want/wantList.ts';
import s from './share.module.css';

type ShareLinkPanelProps = {
  target: ShareTargetKind;
  title: string;
  books: PublicBook[];
  shelfId?: string | null;
  shelf?: Shelf;
  ownedBooks?: BookEntry[];
  wanted?: WantedBook[];
};

export default function ShareLinkPanel({
  target,
  title,
  books,
  shelfId = null,
  shelf,
  ownedBooks,
  wanted,
}: ShareLinkPanelProps) {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const [link, setLink] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');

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
        books,
        shelf,
        ownedBooks,
        wanted,
      });
      setSlug(created.slug);
      setLink(created.url);
      setNotice('Public link ready. It shows covers, titles, and authors.');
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

  return (
    <section className={`glass ${s.panel}`} aria-label={`Share ${title}`}>
      <h2 className={s.bookTitle}>Share {title}</h2>
      <p className={s.note}>
        A read-only link for anyone with the address. It shows covers, titles, and authors. You can turn it off.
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
