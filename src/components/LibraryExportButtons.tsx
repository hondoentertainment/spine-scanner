import { Download } from 'lucide-react';
import type { BookEntry, Shelf } from '../types.ts';
import { recordBackupExport } from '../utils/backupReminder.ts';
import { downloadTextFile } from '../utils/downloadTextFile.ts';
import { exportToGoodreadsCSV } from '../utils/goodreadsExport.ts';
import { exportToSpineScannerCSV } from '../utils/spineLibraryCsv.ts';
import { useToast } from './Toast.tsx';

interface LibraryExportButtonsProps {
  books: BookEntry[];
  shelves?: Shelf[];
  className?: string;
  showIcon?: boolean;
}

function fileDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Downloads that sit beside Import from Goodreads or StoryGraph. */
export default function LibraryExportButtons({
  books,
  shelves = [],
  className,
  showIcon = false,
}: LibraryExportButtonsProps) {
  const { toast } = useToast();

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          downloadTextFile(
            exportToSpineScannerCSV(books, shelves),
            `spinescanner_library_${fileDate()}.csv`,
            'text/csv',
          );
          recordBackupExport('spine');
          toast('Spine Scanner CSV downloaded', 'success');
        }}
      >
        {showIcon && <Download size={16} aria-hidden />}
        Download Spine Scanner CSV
      </button>
      <button
        type="button"
        className={className}
        onClick={() => {
          downloadTextFile(
            exportToGoodreadsCSV(books),
            `spinescanner_goodreads_${fileDate()}.csv`,
            'text/csv',
          );
          recordBackupExport('goodreads');
          toast('Goodreads CSV downloaded', 'success');
        }}
      >
        {showIcon && <Download size={16} aria-hidden />}
        Download Goodreads CSV
      </button>
    </>
  );
}
