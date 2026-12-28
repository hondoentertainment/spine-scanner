import { useMemo, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Barcode, Camera, ChevronRight, ImagePlus, Library, ScanText } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { preloadScanner } from '../app/lazyViews.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import { formatRelativeTime } from '../utils/formatRelativeTime.ts';
import BookCover from '../components/BookCover.tsx';
import s from './ScanView.module.css';

interface StartProps {
  online: boolean;
  onPhoto: (file: File) => void;
  manual: ReactNode;
  batch: ReactNode;
  feedback: ReactNode;
  loading: boolean;
  shelfTag?: ReactNode;
}

const single = [
  { mode: 'barcode', title: 'Scan barcode', hint: 'Use the ISBN on the back cover', Icon: Barcode },
  { mode: 'ocr', title: 'Read a spine', hint: 'Frame the text on one book', Icon: ScanText },
] as const;

function SaveStatus({ online }: { online: boolean }) {
  const user = useAuthStore(store => store.user);
  const pending = useSyncQueue(store => store.pendingChanges);
  const lastSync = useSyncQueue(store => store.lastSyncedAt);
  const label = !user ? 'Saved on this device' : pending
    ? pending + (pending === 1 ? ' change to sync' : ' changes to sync')
    : lastSync ? 'Synced ' + formatRelativeTime(lastSync) : 'Saved on this device';
  return (
    <div className={s.saveStatus}>
      {!online && <strong>Offline</strong>}
      <span>{label}</span>
    </div>
  );
}

function RecentBooks() {
  const books = useBookStore(store => store.books);
  const recent = useMemo(() => [...books].sort((a, b) => b.dateAdded.localeCompare(a.dateAdded)).slice(0, 4), [books]);
  return (
    <section className={s.recent} aria-labelledby="latest-books">
      <div className={s.sectionHead}>
        <h3 id="latest-books">Recently added</h3>
        <Link to="/library">View library <ArrowRight size={16} aria-hidden /></Link>
      </div>
      {recent.length ? (
        <ul className={s.recentList}>
          {recent.map(book => (
            <li key={book.id}>
              <Link to={`/library?id=${encodeURIComponent(book.id)}`}>
                <BookCover className={s.cover} title={book.title} author={book.author} coverImg={book.coverImg} />
                <span className={s.recentCopy}>
                  <strong>{book.title}</strong>
                  <span>{book.author}</span>
                  {book.needsReview && <small>Needs review</small>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className={s.empty}>
          <Library size={25} strokeWidth={1.6} aria-hidden />
          <p>Books you add will appear here.</p>
        </div>
      )}
    </section>
  );
}

/** A scan launch is explicit. The shelf image never stands in for camera data. */
export default function ScanStart({ online, onPhoto, manual, batch, feedback, loading, shelfTag }: StartProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={s.start}>
      <div className={s.titleRow}>
        <h2>Scan books</h2>
        {batch}
      </div>
      {feedback}
      <div className={s.workspace}>
        <Link className={s.live} to="/scan?mode=shelf" state={{ returnOnShelfExit: true }}
          onPointerEnter={preloadScanner} onFocus={preloadScanner}>
          <img className={s.shelf} src={`${import.meta.env.BASE_URL}shelf.webp`} alt="" fetchPriority="high" />
          <span className={s.finder} aria-hidden="true"><i /><i /><i /><i /><span /></span>
          <div className={s.liveCaption}>
            <div>
              <h3>Live shelf</h3>
              <p>Scan a row and review each title.</p>
            </div>
            <span className={s.openCamera}><Camera size={20} aria-hidden /> Start scan</span>
          </div>
        </Link>

        <section className={s.alternatives} aria-label="More ways to add books">
          {single.map(({ mode, title, hint, Icon }) => (
            <Link key={mode} className={s.choice} to={`/scan?mode=${mode}`} state={{ returnOnShelfExit: true }}
              onPointerEnter={preloadScanner} onFocus={preloadScanner}>
              <span className={s.choiceIcon}><Icon size={25} strokeWidth={1.75} aria-hidden /></span>
              <span><strong>{title}</strong><span>{hint}</span></span>
              <ChevronRight size={18} aria-hidden />
            </Link>
          ))}
          <button className={s.choice} type="button" onClick={() => input.current?.click()}
            onPointerEnter={preloadScanner} onFocus={preloadScanner} disabled={loading}>
            <span className={s.choiceIcon}><ImagePlus size={23} strokeWidth={1.75} aria-hidden /></span>
            <span><strong>Upload shelf photo</strong><span>Choose an image from this device</span></span>
            <ChevronRight size={18} aria-hidden />
          </button>
          <input type="file" accept="image/*" ref={input} hidden data-testid="start-shelf-photo" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) onPhoto(file);
          }} />
          <div className={s.manual}>
            <label htmlFor="manual-isbn">Enter ISBN</label>
            {manual}
          </div>
          {shelfTag}
        </section>
      </div>
      <RecentBooks />
      <SaveStatus online={online} />
    </div>
  );
}
