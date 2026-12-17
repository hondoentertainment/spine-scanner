import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKUP_EXPORT_FORMATS,
  BACKUP_REMINDER_MIN_BOOKS,
  BACKUP_REMINDER_SNOOZE_DAYS,
  BACKUP_REMINDER_STALE_DAYS,
  BACKUP_REMINDER_STORAGE_KEY,
  backupReminderCopy,
  countsAsBackupExport,
  isSharePath,
  readBackupReminder,
  recordBackupExport,
  shouldShowBackupReminder,
  snoozeBackupReminder,
  subscribeToBackupReminder,
  type BackupReminderInput,
} from '../backupReminder';

const DAY = 24 * 60 * 60 * 1000;
const EXPORTED_AT = '2026-01-01T00:00:00.000Z';
const EXPORTED_MS = Date.parse(EXPORTED_AT);

function input(overrides: Partial<BackupReminderInput> = {}): BackupReminderInput {
  return {
    bookCount: BACKUP_REMINDER_MIN_BOOKS,
    now: EXPORTED_MS + BACKUP_REMINDER_STALE_DAYS * DAY,
    lastExportAt: null,
    snoozedUntil: null,
    onboarding: false,
    sharePage: false,
    ...overrides,
  };
}

describe('backup reminder thresholds', () => {
  it('keeps the book, stale, and snooze thresholds as named constants', () => {
    expect(BACKUP_REMINDER_MIN_BOOKS).toBe(10);
    expect(BACKUP_REMINDER_STALE_DAYS).toBe(30);
    expect(BACKUP_REMINDER_SNOOZE_DAYS).toBe(30);
  });
});

describe('countsAsBackupExport', () => {
  it('counts JSON and the CSV backups, and ignores print and migration files', () => {
    expect(BACKUP_EXPORT_FORMATS).toEqual(['json', 'spine', 'goodreads']);
    for (const format of BACKUP_EXPORT_FORMATS) {
      expect(countsAsBackupExport(format)).toBe(true);
    }
    for (const format of ['html', 'librarything', 'storygraph', 'ics', 'notion', '']) {
      expect(countsAsBackupExport(format)).toBe(false);
    }
  });
});

describe('isSharePath', () => {
  it('matches public share routes and leaves the app routes alone', () => {
    expect(isSharePath('/s')).toBe(true);
    expect(isSharePath('/s/abc')).toBe(true);
    expect(isSharePath('/s/abc/extra')).toBe(true);
    expect(isSharePath('/')).toBe(false);
    expect(isSharePath('/home')).toBe(false);
    expect(isSharePath('/data')).toBe(false);
    expect(isSharePath('/scan')).toBe(false);
    expect(isSharePath('/share')).toBe(false);
    expect(isSharePath('/settings')).toBe(false);
  });
});

describe('shouldShowBackupReminder', () => {
  it('stays hidden below 10 books and appears at 10 when nothing has been exported', () => {
    expect(shouldShowBackupReminder(input({ bookCount: 9 }))).toBe(false);
    expect(shouldShowBackupReminder(input({ bookCount: 0 }))).toBe(false);
    expect(shouldShowBackupReminder(input({ bookCount: -1 }))).toBe(false);
    expect(shouldShowBackupReminder(input({ bookCount: Number.NaN }))).toBe(false);
    expect(shouldShowBackupReminder(input({ bookCount: Number.POSITIVE_INFINITY }))).toBe(false);
    expect(shouldShowBackupReminder(input({ bookCount: 10 }))).toBe(true);
    expect(shouldShowBackupReminder(input({ bookCount: 40 }))).toBe(true);
  });

  it('treats a missing or unreadable export time as never exported', () => {
    expect(shouldShowBackupReminder(input({ lastExportAt: null }))).toBe(true);
    expect(shouldShowBackupReminder(input({ lastExportAt: '' }))).toBe(true);
    expect(shouldShowBackupReminder(input({ lastExportAt: 'not-a-date' }))).toBe(true);
  });

  it('appears at 30 days and stays quiet the day before', () => {
    const staleAt = EXPORTED_MS + BACKUP_REMINDER_STALE_DAYS * DAY;
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now: staleAt - 1,
    }))).toBe(false);
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now: staleAt,
    }))).toBe(true);
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now: staleAt + 12 * 60 * 60 * 1000,
    }))).toBe(true);
  });

  it('stays hidden when the recorded export is in the future', () => {
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now: EXPORTED_MS - DAY,
    }))).toBe(false);
  });

  it('hides on a public share page and during onboarding', () => {
    expect(shouldShowBackupReminder(input({ sharePage: true, bookCount: 80 }))).toBe(false);
    expect(shouldShowBackupReminder(input({ onboarding: true, bookCount: 80 }))).toBe(false);
    expect(shouldShowBackupReminder(input({ sharePage: true, onboarding: true }))).toBe(false);
  });

  it('snoozes until the saved instant, then shows again if the backup is still stale', () => {
    const now = EXPORTED_MS + 40 * DAY;
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now,
      snoozedUntil: new Date(now + 1).toISOString(),
    }))).toBe(false);
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now,
      snoozedUntil: new Date(now).toISOString(),
    }))).toBe(true);
    expect(shouldShowBackupReminder(input({
      lastExportAt: EXPORTED_AT,
      now: EXPORTED_MS + 10 * DAY,
      snoozedUntil: new Date(EXPORTED_MS).toISOString(),
    }))).toBe(false);
  });

  it('ignores an unreadable snooze and a non-finite clock', () => {
    expect(shouldShowBackupReminder(input({ snoozedUntil: 'later' }))).toBe(true);
    expect(shouldShowBackupReminder(input({ now: Number.NaN }))).toBe(false);
  });
});

describe('backupReminderCopy', () => {
  const now = EXPORTED_MS + 46 * DAY;

  it('describes a library that has never been exported', () => {
    expect(backupReminderCopy(12, null, now)).toBe(
      '12 books are only in this browser. Export a JSON backup to keep a copy.',
    );
    expect(backupReminderCopy(1, null, now)).toBe(
      'This book is only in this browser. Export a JSON backup to keep a copy.',
    );
    expect(backupReminderCopy(12, 'not-a-date', now)).toBe(
      '12 books are only in this browser. Export a JSON backup to keep a copy.',
    );
  });

  it('describes how long it has been since the last backup', () => {
    expect(backupReminderCopy(12, EXPORTED_AT, now)).toBe(
      'The last backup was 46 days ago. Export a JSON backup of these 12 books.',
    );
    expect(backupReminderCopy(1, EXPORTED_AT, EXPORTED_MS + 30 * DAY)).toBe(
      'The last backup was 30 days ago. Export a JSON backup of this book.',
    );
    expect(backupReminderCopy(12, EXPORTED_AT, EXPORTED_MS + 30 * DAY + 12 * 60 * 60 * 1000)).toBe(
      'The last backup was 30 days ago. Export a JSON backup of these 12 books.',
    );
  });
});

describe('backup reminder storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records a backup export, clears a snooze, and ignores other formats', () => {
    snoozeBackupReminder(new Date(EXPORTED_MS));
    expect(readBackupReminder().snoozedUntil).toBe(
      new Date(EXPORTED_MS + BACKUP_REMINDER_SNOOZE_DAYS * DAY).toISOString(),
    );

    expect(recordBackupExport('html', new Date(EXPORTED_MS))).toBeNull();
    expect(readBackupReminder().snoozedUntil).not.toBeNull();

    const saved = recordBackupExport('json', new Date('2026-02-02T03:04:05.000Z'));
    expect(saved).toEqual({
      lastExportAt: '2026-02-02T03:04:05.000Z',
      snoozedUntil: null,
    });
    expect(readBackupReminder()).toEqual(saved);
    expect(JSON.parse(localStorage.getItem(BACKUP_REMINDER_STORAGE_KEY) ?? '')).toEqual(saved);
  });

  it('keeps the last export time when the reminder is snoozed', () => {
    recordBackupExport('goodreads', new Date(EXPORTED_AT));
    const snoozed = snoozeBackupReminder(new Date('2026-03-01T00:00:00.000Z'));
    expect(snoozed).toEqual({
      lastExportAt: EXPORTED_AT,
      snoozedUntil: '2026-03-31T00:00:00.000Z',
    });
    expect(recordBackupExport('spine', new Date('2026-04-01T00:00:00.000Z'))).toEqual({
      lastExportAt: '2026-04-01T00:00:00.000Z',
      snoozedUntil: null,
    });
  });

  it('falls back to an empty record for malformed storage', () => {
    for (const raw of ['{', 'null', '[]', '42', '"hi"', '{ "lastExportAt": 5, "snoozedUntil": true }']) {
      localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, raw);
      expect(readBackupReminder()).toEqual({ lastExportAt: null, snoozedUntil: null });
    }
    localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, JSON.stringify({
      lastExportAt: EXPORTED_AT,
      snoozedUntil: '',
      extra: true,
    }));
    expect(readBackupReminder()).toEqual({ lastExportAt: EXPORTED_AT, snoozedUntil: null });
  });

  it('does not throw when storage reads or writes fail', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota');
    });
    expect(recordBackupExport('json', new Date(EXPORTED_AT))).toEqual({
      lastExportAt: EXPORTED_AT,
      snoozedUntil: null,
    });
    vi.restoreAllMocks();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied');
    });
    expect(readBackupReminder()).toEqual({ lastExportAt: null, snoozedUntil: null });
    expect(snoozeBackupReminder(new Date(EXPORTED_MS)).lastExportAt).toBeNull();
  });

  it('notifies this tab and other storage keys, then stops after unsubscribe', () => {
    const listener = vi.fn();
    const stop = subscribeToBackupReminder(listener);

    recordBackupExport('json', new Date(EXPORTED_AT));
    snoozeBackupReminder(new Date(EXPORTED_MS));
    recordBackupExport('notion', new Date(EXPORTED_MS));
    expect(listener).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    expect(listener).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new StorageEvent('storage', { key: BACKUP_REMINDER_STORAGE_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(listener).toHaveBeenCalledTimes(4);

    stop();
    recordBackupExport('spine', new Date('2026-05-01T00:00:00.000Z'));
    expect(listener).toHaveBeenCalledTimes(4);
  });
});
