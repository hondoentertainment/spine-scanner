import React, { useEffect, useRef, useState } from 'react';
import type { BookEntry } from '../types.ts';
import {
  canShareLoanReminder,
  copyLoanReminder,
  loanReminderDraft,
  shareLoanReminder,
} from '../utils/loanReminder.ts';
import { useToast } from './Toast.tsx';
import s from './LoanReminderPanel.module.css';

interface LoanReminderPanelProps {
  book: BookEntry;
  onClose: () => void;
}

const LoanReminderPanel: React.FC<LoanReminderPanelProps> = ({ book, onClose }) => {
  const { toast } = useToast();
  const draft = loanReminderDraft(book);
  const [sharing, setSharing] = useState(false);
  const canShare = canShareLoanReminder();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (panel && typeof panel.scrollIntoView === 'function') {
      panel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, []);

  if (!draft) return null;

  const handleShare = async () => {
    setSharing(true);
    const outcome = await shareLoanReminder(book);
    setSharing(false);
    if (outcome === 'shared') {
      toast('Reminder ready to send', 'success');
      onClose();
      return;
    }
    if (outcome === 'cancelled') return;
    toast('Use Text or Email to send this reminder.', 'info');
  };

  const handleCopy = async () => {
    const ok = await copyLoanReminder(draft.text);
    toast(ok ? 'Reminder copied' : 'Could not copy the reminder', ok ? 'success' : 'error');
  };

  return (
    <div ref={panelRef} className={s.panel} role="region" aria-label={`Reminder for ${book.title}`}>
      <p className={s.lede}>
        Ready-made message for {book.loan?.borrowerName || book.lentTo || 'the borrower'}. You send it from Messages, Mail, or the share sheet.
      </p>
      <p className={s.message}>{draft.text}</p>
      <div className={s.actions}>
        {canShare && (
          <button type="button" className={s.actionBtn} onClick={() => void handleShare()} disabled={sharing}>
            {sharing ? 'Opening…' : 'Share'}
          </button>
        )}
        <a className={s.actionBtn} href={draft.smsHref} aria-label={`Text reminder for ${book.title}`}>
          Text
        </a>
        <a className={s.actionBtn} href={draft.mailtoHref} aria-label={`Email reminder for ${book.title}`}>
          Email
        </a>
        <button type="button" className={s.actionBtn} onClick={() => void handleCopy()}>
          Copy
        </button>
        <button type="button" className={s.actionBtn} onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
};

export default LoanReminderPanel;
