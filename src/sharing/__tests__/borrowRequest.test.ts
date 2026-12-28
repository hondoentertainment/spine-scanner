import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  borrowRequestDraft,
  borrowRequestMailtoHref,
  borrowRequestSmsHref,
  buildBorrowRequestMessage,
  canShareBorrowRequest,
  copyBorrowRequest,
  shareBorrowRequest,
} from '../borrowRequest';

describe('buildBorrowRequestMessage', () => {
  it('asks to borrow a titled book from a named friend', () => {
    expect(buildBorrowRequestMessage('Ada', 'Dune', 'Frank Herbert')).toBe(
      'Hey Ada, could I borrow Dune by Frank Herbert sometime?',
    );
  });

  it('falls back when the friend or author is blank', () => {
    expect(buildBorrowRequestMessage('  ', 'Dune', '')).toBe(
      'Hey there, could I borrow Dune sometime?',
    );
  });
});

describe('borrowRequestDraft', () => {
  it('builds SMS and mail links from the ready-made message', () => {
    const draft = borrowRequestDraft('Ada', 'Dune', 'Frank Herbert');
    expect(draft.subject).toBe('Borrow Dune');
    expect(draft.smsHref).toBe(borrowRequestSmsHref(draft.text));
    expect(draft.mailtoHref).toBe(borrowRequestMailtoHref(draft.subject, draft.text));
    expect(decodeURIComponent(draft.smsHref)).toContain('could I borrow Dune');
  });
});

describe('shareBorrowRequest', () => {
  const originalShare = navigator.share;

  afterEach(() => {
    Object.assign(navigator, { share: originalShare });
    vi.restoreAllMocks();
  });

  it('opens the share sheet with the edited message', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share, canShare: () => true });
    await expect(shareBorrowRequest('Borrow Dune', 'Hey Ada, could I borrow Dune by Frank Herbert sometime?')).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({
      title: 'Borrow Dune',
      text: 'Hey Ada, could I borrow Dune by Frank Herbert sometime?',
    });
  });

  it('reports when sharing is unavailable', async () => {
    Object.assign(navigator, { share: undefined });
    expect(canShareBorrowRequest()).toBe(false);
    await expect(shareBorrowRequest('Borrow Dune', 'Hey Ada')).resolves.toBe('unavailable');
  });
});

describe('copyBorrowRequest', () => {
  it('copies the message when the clipboard is available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await expect(copyBorrowRequest('Hey Ada')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('Hey Ada');
  });
});
