import { useEffect, useMemo, useRef, useState } from 'react';
import {
  borrowRequestDraft,
  borrowRequestMailtoHref,
  borrowRequestSmsHref,
  canShareBorrowRequest,
  copyBorrowRequest,
  shareBorrowRequest,
} from '../sharing/borrowRequest.ts';
import {
  findBorrowRequest,
  trackBorrowRequest,
  updateBorrowRequestStatus,
  type BorrowRequest,
} from '../sharing/followedShelves.ts';
import { useToast } from './Toast.tsx';
import s from './AskToBorrowPanel.module.css';

interface AskToBorrowPanelProps {
  slug: string;
  friendName: string;
  title: string;
  author: string;
  onClose: () => void;
}

export default function AskToBorrowPanel({
  slug,
  friendName,
  title,
  author,
  onClose,
}: AskToBorrowPanelProps) {
  const { toast } = useToast();
  const draft = useMemo(() => borrowRequestDraft(friendName, title, author), [friendName, title, author]);
  const [text, setText] = useState(draft.text);
  const [sharing, setSharing] = useState(false);
  const [tracked, setTracked] = useState<BorrowRequest | null>(() => findBorrowRequest(slug, title, author));
  const canShare = canShareBorrowRequest();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(draft.text);
  }, [draft.text]);

  useEffect(() => {
    const panel = panelRef.current;
    if (panel && typeof panel.scrollIntoView === 'function') {
      panel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, []);

  const handleShare = async () => {
    setSharing(true);
    const outcome = await shareBorrowRequest(draft.subject, text);
    setSharing(false);
    if (outcome === 'shared') {
      toast('Borrow request ready to send', 'success');
      onClose();
      return;
    }
    if (outcome === 'cancelled') return;
    toast('Use Text or Email to send this request.', 'info');
  };

  const handleCopy = async () => {
    const ok = await copyBorrowRequest(text);
    toast(ok ? 'Borrow request copied' : 'Could not copy the request', ok ? 'success' : 'error');
  };

  const handleTrack = (status: 'requested' | 'borrowed') => {
    const next = tracked
      ? updateBorrowRequestStatus(tracked.id, status)
      : trackBorrowRequest({ slug, friendLabel: friendName, title, author, status });
    setTracked(next);
    toast(status === 'borrowed' ? 'Tracked as borrowed' : 'Tracked as requested', 'success');
  };

  return (
    <div ref={panelRef} className={s.panel} role="region" aria-label={`Ask to borrow ${title}`}>
      <p className={s.lede}>
        Ready-made message for {friendName || 'your friend'}. Edit it if you like, then share, text, email, or copy. You send it yourself.
      </p>
      <label className={s.lede} htmlFor={`borrow-message-${slug}-${title}`}>
        Borrow request message
      </label>
      <textarea
        id={`borrow-message-${slug}-${title}`}
        className={s.message}
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-label={`Borrow request message for ${title}`}
      />
      <div className={s.actions}>
        {canShare && (
          <button type="button" className={s.actionBtn} onClick={() => void handleShare()} disabled={sharing}>
            {sharing ? 'Opening…' : 'Share'}
          </button>
        )}
        <a className={s.actionBtn} href={borrowRequestSmsHref(text)} aria-label={`Text borrow request for ${title}`}>
          Text
        </a>
        <a
          className={s.actionBtn}
          href={borrowRequestMailtoHref(draft.subject, text)}
          aria-label={`Email borrow request for ${title}`}
        >
          Email
        </a>
        <button type="button" className={s.actionBtn} onClick={() => void handleCopy()}>
          Copy
        </button>
        <button type="button" className={s.actionBtn} onClick={onClose}>
          Done
        </button>
      </div>
      <div className={s.track}>
        {tracked?.status !== 'requested' && tracked?.status !== 'borrowed' && (
          <button type="button" className={s.actionBtn} onClick={() => handleTrack('requested')}>
            Track as requested
          </button>
        )}
        {tracked?.status !== 'borrowed' && (
          <button type="button" className={s.actionBtn} onClick={() => handleTrack('borrowed')}>
            Track as borrowed
          </button>
        )}
        {tracked && (
          <p className={s.lede} role="status">
            {tracked.status === 'borrowed' ? 'Tracked as borrowed.' : 'Tracked as requested.'}
          </p>
        )}
      </div>
    </div>
  );
}
