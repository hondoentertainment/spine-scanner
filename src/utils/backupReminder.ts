import { pluralize } from './plural.ts';

/** Show the reminder once the library is large enough that losing it would matter. */
export const BACKUP_REMINDER_MIN_BOOKS = 10;

/** Days since the last JSON or CSV backup before the reminder appears. Never exported counts. */
export const BACKUP_REMINDER_STALE_DAYS = 30;

/** Days to stay quiet after Remind me later. */
export const BACKUP_REMINDER_SNOOZE_DAYS = 30;

export const BACKUP_REMINDER_STORAGE_KEY = 'spine-scanner.backup-reminder';

const DAY_MS = 24 * 60 * 60 * 1000;
const BACKUP_REMINDER_EVENT = 'spine-scanner:backup-reminder';

/**
 * Formats that are a restorable copy of the library.
 * JSON is the full backup. Spine Scanner CSV and Goodreads CSV are the
 * portable exports. Print, calendar, and migration files do not count.
 */
export const BACKUP_EXPORT_FORMATS = ['json', 'spine', 'goodreads'] as const;

export type BackupExportFormat = (typeof BACKUP_EXPORT_FORMATS)[number];

export interface BackupReminderState {
  lastExportAt: string | null;
  snoozedUntil: string | null;
}

export interface BackupReminderInput {
  bookCount: number;
  now: number;
  lastExportAt: string | null;
  snoozedUntil: string | null;
  /** True while onboarding is not finished. */
  onboarding: boolean;
  /** True on a public /s/ share page. Router pathnames do not include the deploy basename. */
  sharePage: boolean;
}

const EMPTY_STATE: BackupReminderState = { lastExportAt: null, snoozedUntil: null };

export function countsAsBackupExport(format: string): format is BackupExportFormat {
  return (BACKUP_EXPORT_FORMATS as readonly string[]).includes(format);
}

/** Public share routes are /s and /s/:slug. */
export function isSharePath(pathname: string): boolean {
  return pathname === '/s' || pathname.startsWith('/s/');
}

function parsedTime(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function asTimestamp(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function readBackupReminder(): BackupReminderState {
  try {
    const raw = localStorage.getItem(BACKUP_REMINDER_STORAGE_KEY);
    if (!raw) return { ...EMPTY_STATE };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...EMPTY_STATE };
    const record = parsed as { lastExportAt?: unknown; snoozedUntil?: unknown };
    return {
      lastExportAt: asTimestamp(record.lastExportAt),
      snoozedUntil: asTimestamp(record.snoozedUntil),
    };
  } catch {
    return { ...EMPTY_STATE };
  }
}

function writeBackupReminder(state: BackupReminderState): void {
  try {
    localStorage.setItem(BACKUP_REMINDER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* Private mode or a full quota. The in-memory update still applies for this visit. */
  }
}

function notifyBackupReminder(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(BACKUP_REMINDER_EVENT));
}

/** Record a successful backup export. Other formats are ignored. */
export function recordBackupExport(format: string, at: Date = new Date()): BackupReminderState | null {
  if (!countsAsBackupExport(format)) return null;
  const next: BackupReminderState = {
    lastExportAt: at.toISOString(),
    snoozedUntil: null,
  };
  writeBackupReminder(next);
  notifyBackupReminder();
  return next;
}

export function snoozeBackupReminder(now: Date = new Date()): BackupReminderState {
  const current = readBackupReminder();
  const next: BackupReminderState = {
    lastExportAt: current.lastExportAt,
    snoozedUntil: new Date(now.getTime() + BACKUP_REMINDER_SNOOZE_DAYS * DAY_MS).toISOString(),
  };
  writeBackupReminder(next);
  notifyBackupReminder();
  return next;
}

export function subscribeToBackupReminder(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== BACKUP_REMINDER_STORAGE_KEY) return;
    onChange();
  };
  window.addEventListener(BACKUP_REMINDER_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(BACKUP_REMINDER_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function shouldShowBackupReminder(input: BackupReminderInput): boolean {
  if (input.sharePage || input.onboarding) return false;
  if (!Number.isFinite(input.now) || !Number.isFinite(input.bookCount)) return false;
  if (input.bookCount < BACKUP_REMINDER_MIN_BOOKS) return false;

  const snoozedUntil = parsedTime(input.snoozedUntil);
  if (snoozedUntil !== null && snoozedUntil > input.now) return false;

  const lastExportAt = parsedTime(input.lastExportAt);
  if (lastExportAt === null) return true;
  return input.now - lastExportAt >= BACKUP_REMINDER_STALE_DAYS * DAY_MS;
}

export function backupReminderCopy(bookCount: number, lastExportAt: string | null, now: number): string {
  const count = Number.isFinite(bookCount) ? Math.max(0, Math.trunc(bookCount)) : 0;
  const books = pluralize(count, 'book');
  const exportedAt = parsedTime(lastExportAt);
  if (exportedAt === null || !Number.isFinite(now) || exportedAt > now) {
    return count === 1
      ? 'This book is only in this browser. Export a JSON backup to keep a copy.'
      : `${books} are only in this browser. Export a JSON backup to keep a copy.`;
  }
  const days = Math.max(BACKUP_REMINDER_STALE_DAYS, Math.floor((now - exportedAt) / DAY_MS));
  const dayWord = days === 1 ? 'day' : 'days';
  const subject = count === 1 ? 'this book' : `these ${books}`;
  return `The last backup was ${days} ${dayWord} ago. Export a JSON backup of ${subject}.`;
}
