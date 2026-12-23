/**
 * Hand a loan reminder to the device. The app never sends SMS or email itself.
 */
import type { BookEntry } from '../types.ts';
import { loanReminderSubject, loanReminderText } from './loans.ts';

export type LoanReminderShareOutcome = 'shared' | 'cancelled' | 'unavailable';

export interface LoanReminderDraft {
  subject: string;
  text: string;
  smsHref: string;
  mailtoHref: string;
}

/** SMS composer URL. iOS and Android both accept `sms:?&body=`. */
export function loanReminderSmsHref(text: string): string {
  return `sms:?&body=${encodeURIComponent(text)}`;
}

/** Mail composer URL with no recipient, so the user picks the borrower. */
export function loanReminderMailtoHref(subject: string, text: string): string {
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

export function loanReminderDraft(book: BookEntry, now = new Date()): LoanReminderDraft | null {
  const text = loanReminderText(book, now);
  const subject = loanReminderSubject(book);
  if (!text || !subject) return null;
  return {
    subject,
    text,
    smsHref: loanReminderSmsHref(text),
    mailtoHref: loanReminderMailtoHref(subject, text),
  };
}

export function canShareLoanReminder(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/**
 * Open the device share sheet with the reminder text.
 * Must be called from a click handler so the tap still counts as a user gesture.
 */
export async function shareLoanReminder(book: BookEntry, now = new Date()): Promise<LoanReminderShareOutcome> {
  const draft = loanReminderDraft(book, now);
  if (!draft || !canShareLoanReminder()) return 'unavailable';
  const payload: ShareData = { title: draft.subject, text: draft.text };
  try {
    if (typeof navigator.canShare === 'function' && navigator.canShare(payload) === false) {
      return 'unavailable';
    }
    await navigator.share(payload);
    return 'shared';
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
    return 'unavailable';
  }
}

export async function copyLoanReminder(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
