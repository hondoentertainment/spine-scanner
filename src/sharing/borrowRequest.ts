/**
 * Hand a borrow request to the device. The app never sends SMS or email itself.
 */

export type BorrowShareOutcome = 'shared' | 'cancelled' | 'unavailable';

export interface BorrowRequestDraft {
  subject: string;
  text: string;
  smsHref: string;
  mailtoHref: string;
}

/** Ready-made ask: Hey [Name], could I borrow [Title] by [Author] sometime? */
export function buildBorrowRequestMessage(friendName: string, title: string, author: string): string {
  const name = friendName.trim() || 'there';
  const bookTitle = title.trim() || 'this book';
  const bookAuthor = author.trim();
  if (bookAuthor) return `Hey ${name}, could I borrow ${bookTitle} by ${bookAuthor} sometime?`;
  return `Hey ${name}, could I borrow ${bookTitle} sometime?`;
}

export function borrowRequestSubject(title: string): string {
  const bookTitle = title.trim() || 'a book';
  return `Borrow ${bookTitle}`;
}

export function borrowRequestSmsHref(text: string): string {
  return `sms:?&body=${encodeURIComponent(text)}`;
}

export function borrowRequestMailtoHref(subject: string, text: string): string {
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

export function borrowRequestDraft(friendName: string, title: string, author: string): BorrowRequestDraft {
  const text = buildBorrowRequestMessage(friendName, title, author);
  const subject = borrowRequestSubject(title);
  return {
    subject,
    text,
    smsHref: borrowRequestSmsHref(text),
    mailtoHref: borrowRequestMailtoHref(subject, text),
  };
}

export function canShareBorrowRequest(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/**
 * Open the device share sheet with the borrow message.
 * Must be called from a click handler so the tap still counts as a user gesture.
 */
export async function shareBorrowRequest(subject: string, text: string): Promise<BorrowShareOutcome> {
  if (!canShareBorrowRequest()) return 'unavailable';
  const payload: ShareData = { title: subject, text };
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

export async function copyBorrowRequest(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
