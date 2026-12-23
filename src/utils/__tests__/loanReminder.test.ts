import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookEntry } from '../../types';
import { lendBook } from '../loans';
import {
  canShareLoanReminder,
  copyLoanReminder,
  loanReminderDraft,
  loanReminderMailtoHref,
  loanReminderSmsHref,
  shareLoanReminder,
} from '../loanReminder';
import { formatLocaleDate } from '../formatDate';

const book = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'reading',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const lent = lendBook(book(), { borrowerName: 'Ada', dueAt: '2026-12-01', lentAt: '2026-10-01T00:00:00.000Z' });

describe('loan reminder links', () => {
  it('fills SMS and email composers with the title and due date', () => {
    const draft = loanReminderDraft(lent);
    expect(draft).not.toBeNull();
    expect(draft?.text).toContain('1984');
    expect(draft?.text).toContain(formatLocaleDate('2026-12-01'));
    expect(draft?.smsHref).toBe(loanReminderSmsHref(draft!.text));
    expect(draft?.mailtoHref).toBe(loanReminderMailtoHref(draft!.subject, draft!.text));
    expect(draft?.smsHref.startsWith('sms:?&body=')).toBe(true);
    expect(decodeURIComponent(draft!.smsHref)).toContain('1984');
    expect(decodeURIComponent(draft!.mailtoHref)).toContain(formatLocaleDate('2026-12-01'));
    expect(draft?.mailtoHref.startsWith('mailto:?')).toBe(true);
  });

  it('returns no draft when the copy is on the shelf', () => {
    expect(loanReminderDraft(book())).toBeNull();
  });
});

describe('shareLoanReminder', () => {
  const originalShare = navigator.share;
  const originalCanShare = navigator.canShare;

  afterEach(() => {
    Object.assign(navigator, { share: originalShare, canShare: originalCanShare });
    vi.restoreAllMocks();
  });

  it('opens the device share sheet with the reminder text', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share, canShare: () => true });
    expect(canShareLoanReminder()).toBe(true);
    await expect(shareLoanReminder(lent)).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({
      title: 'Reminder: 1984',
      text: expect.stringContaining('1984'),
    });
    expect(share.mock.calls[0][0].text).toContain(formatLocaleDate('2026-12-01'));
  });

  it('treats a cancelled share sheet as cancelled', async () => {
    const abort = new Error('share cancelled');
    abort.name = 'AbortError';
    Object.assign(navigator, {
      share: vi.fn().mockRejectedValue(abort),
      canShare: () => true,
    });
    await expect(shareLoanReminder(lent)).resolves.toBe('cancelled');
  });

  it('reports unavailable when the browser cannot share', async () => {
    Object.assign(navigator, { share: undefined, canShare: undefined });
    expect(canShareLoanReminder()).toBe(false);
    await expect(shareLoanReminder(lent)).resolves.toBe('unavailable');
  });
});

describe('copyLoanReminder', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('copies the reminder text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await expect(copyLoanReminder('Hi Ada')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('Hi Ada');
  });
});
