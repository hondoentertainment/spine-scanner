import { useEffect, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { Archive } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import { downloadTextFile } from '../utils/downloadTextFile.ts';
import { exportToJSON } from '../utils/exportFormats.ts';
import {
  BACKUP_REMINDER_SNOOZE_DAYS,
  backupReminderCopy,
  isSharePath,
  readBackupReminder,
  recordBackupExport,
  shouldShowBackupReminder,
  snoozeBackupReminder,
  subscribeToBackupReminder,
  type BackupReminderState,
} from '../utils/backupReminder.ts';
import { useToast } from './Toast.tsx';
import s from './BackupReminder.module.css';

function BackupReminderView({ sharePage }: { sharePage: boolean }) {
  const books = useBookStore((state) => state.books);
  const shelves = useBookStore((state) => state.shelves);
  const onboardingCompleted = useProfileStore((state) => state.preferences.onboardingCompleted);
  const { toast } = useToast();
  const [record, setRecord] = useState<BackupReminderState>(readBackupReminder);

  useEffect(() => subscribeToBackupReminder(() => setRecord(readBackupReminder())), []);

  const now = Date.now();
  const visible = shouldShowBackupReminder({
    bookCount: books.length,
    now,
    lastExportAt: record.lastExportAt,
    snoozedUntil: record.snoozedUntil,
    onboarding: !onboardingCompleted,
    sharePage,
  });

  if (!visible) return null;

  const exportBackup = () => {
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      exportToJSON(books, shelves),
      `spinescanner_${date}.json`,
      'application/json',
    );
    const next = recordBackupExport('json');
    if (next) setRecord(next);
    toast('JSON backup downloaded', 'success');
  };

  return (
    <section className={`glass ${s.banner}`} role="region" aria-label="Backup reminder">
      <Archive size={18} className={s.icon} aria-hidden />
      <div className={s.copy}>
        <p className={s.title}>Back up your library</p>
        <p className={s.detail}>{backupReminderCopy(books.length, record.lastExportAt, now)}</p>
      </div>
      <div className={s.actions}>
        <button type="button" className={s.primary} onClick={exportBackup}>
          Export JSON
        </button>
        <button
          type="button"
          className={s.quiet}
          onClick={() => setRecord(snoozeBackupReminder())}
          aria-label={`Remind me in ${BACKUP_REMINDER_SNOOZE_DAYS} days`}
        >
          Remind me later
        </button>
      </div>
    </section>
  );
}

function BackupReminderOnRoute() {
  const { pathname } = useLocation();
  return <BackupReminderView sharePage={isSharePath(pathname)} />;
}

/** Quiet export nudge for Home and Import & Export. Hidden on /s/ share pages. */
export default function BackupReminder() {
  const inRouter = useInRouterContext();
  if (!inRouter) return <BackupReminderView sharePage={false} />;
  return <BackupReminderOnRoute />;
}
