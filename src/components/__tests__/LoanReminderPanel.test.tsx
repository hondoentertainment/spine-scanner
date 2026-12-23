import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LoanReminderPanel from '../LoanReminderPanel';
import { ToastProvider } from '../Toast';
import { formatLocaleDate } from '../../utils/formatDate';
import type { BookEntry } from '../../types';

const lent: BookEntry = {
  id: 'detail-1',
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
  loan: { borrowerName: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: '2026-12-01' },
  lentTo: 'Ada',
  lentAt: '2026-10-01T00:00:00.000Z',
  dueAt: '2026-12-01',
};

describe('LoanReminderPanel', () => {
  const originalShare = navigator.share;

  afterEach(() => {
    Object.assign(navigator, { share: originalShare });
    vi.restoreAllMocks();
  });

  it('shows the ready-made message and SMS or email links', () => {
    Object.assign(navigator, { share: undefined });
    render(
      <ToastProvider>
        <LoanReminderPanel book={lent} onClose={vi.fn()} />
      </ToastProvider>,
    );

    const region = screen.getByRole('region', { name: 'Reminder for 1984' });
    expect(region).toHaveTextContent('1984');
    expect(region).toHaveTextContent(formatLocaleDate('2026-12-01'));
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();

    const textLink = screen.getByRole('link', { name: 'Text reminder for 1984' });
    const emailLink = screen.getByRole('link', { name: 'Email reminder for 1984' });
    expect(textLink.getAttribute('href')).toMatch(/^sms:\?&body=/);
    expect(decodeURIComponent(textLink.getAttribute('href') ?? '')).toContain('1984');
    expect(emailLink.getAttribute('href')).toMatch(/^mailto:\?/);
    expect(decodeURIComponent(emailLink.getAttribute('href') ?? '')).toContain(formatLocaleDate('2026-12-01'));
  });

  it('opens the share sheet with the reminder when Share is available', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share, canShare: () => true });
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <LoanReminderPanel book={lent} onClose={onClose} />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => {
      expect(share).toHaveBeenCalledWith({
        title: 'Reminder: 1984',
        text: expect.stringContaining('1984'),
      });
    });
    expect(share.mock.calls[0][0].text).toContain(formatLocaleDate('2026-12-01'));
  });
});
