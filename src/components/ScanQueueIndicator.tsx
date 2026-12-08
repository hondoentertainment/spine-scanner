import { CloudOff, RefreshCw } from 'lucide-react';
import { summarizeScanQueue, type QueuedScan } from '../offline/scanQueueLogic.ts';
import { formatIsbnForDisplay } from '../utils/isbnValidation.ts';
import s from './ScanQueueIndicator.module.css';

type ScanQueueIndicatorProps = {
  items: readonly QueuedScan[];
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
};

export default function ScanQueueIndicator({ items, onRetry, onDiscard }: ScanQueueIndicatorProps) {
  const summary = summarizeScanQueue(items);
  if (summary.state === 'idle') return null;
  const failed = items.filter((item) => item.status === 'failed');

  return (
    <section
      className={`glass ${s.panel} ${summary.state === 'failed' ? s.failed : ''} ${summary.state === 'syncing' ? s.syncing : ''}`}
      data-testid="scan-queue-indicator"
      data-state={summary.state}
      data-pending={summary.pending}
      data-syncing={summary.syncing}
      data-failed={summary.failed}
      aria-live="polite"
    >
      <div className={s.heading}>
        {summary.state === 'syncing'
          ? <RefreshCw size={18} className={s.spin} aria-hidden />
          : <CloudOff size={18} aria-hidden />}
        <p className={s.label}>{summary.label}</p>
      </div>
      {summary.state === 'pending' && summary.syncing === 0 && (
        <p className={s.detail}>They will be added when you are back online.</p>
      )}
      {failed.length > 0 && (
        <ul className={s.list}>
          {failed.map((item) => (
            <li key={item.id} className={s.row} data-testid="scan-queue-failed-item">
              <span className={s.isbn}>{formatIsbnForDisplay(item.isbn)}</span>
              <span className={s.actions}>
                <button type="button" className={s.action} onClick={() => onRetry(item.id)}>
                  Retry
                </button>
                <button type="button" className={s.action} onClick={() => onDiscard(item.id)}>
                  Discard
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
