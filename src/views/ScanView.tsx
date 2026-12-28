import { lazy, Suspense, useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Check, Layers, Scan } from 'lucide-react';
import type { ManualIsbnFormHandle } from '../components/ManualIsbnForm.tsx';
import ManualIsbnForm from '../components/ManualIsbnForm.tsx';
import ScanShelfTag from '../components/ScanShelfTag.tsx';
import RouteFallback from '../app/RouteFallback.tsx';
import type { PublicPage } from '../components/PublicInfoPage.tsx';
import type { ShelfReviewItem } from '../shelf/types.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import type { LiveAutoAddRequest, LiveAutoAddResult, ScanHandlerResult, ScanRequestOptions } from '../hooks/useScanCapture.ts';
import ScanStart from './ScanStart.tsx';
import s from './ScanView.module.css';

const Scanner = lazy(() => import('../components/Scanner.tsx'));

type ScanViewProps = {
  online: boolean;
  isbnFormRef: RefObject<ManualIsbnFormHandle | null>;
  loading: boolean;
  error: string | null;
  isbnEntryActive: boolean;
  onIsbnActiveChange: (active: boolean) => void;
  recentAdd: { title: string; isbn: string } | null;
  onDismissRecentAdd: () => void;
  onScan: (isbn: string, options?: ScanRequestOptions) => Promise<ScanHandlerResult> | ScanHandlerResult;
  onPhotoCapture: (imageDataUrl: string) => void;
  onShelfImport: (items: ShelfReviewItem[]) => boolean;
  onLiveAutoAdd?: (request: LiveAutoAddRequest) => Promise<LiveAutoAddResult>;
  onUndoLiveAdd?: (bookId: string) => void;
  openPublicPage: (page: PublicPage) => void;
};

export default function ScanView({
  online,
  isbnFormRef,
  loading,
  error,
  isbnEntryActive,
  onIsbnActiveChange,
  recentAdd,
  onDismissRecentAdd,
  onScan,
  onPhotoCapture,
  onShelfImport,
  onLiveAutoAdd,
  onUndoLiveAdd,
  openPublicPage,
}: ScanViewProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { preferences, updatePreferences } = useProfileStore();
  const [shelfRequest, setShelfRequest] = useState(0);
  const [photo, setPhoto] = useState<File | null>(null);
  const start = location.pathname === '/';
  const file = start ? photo : null;
  const mode = new URLSearchParams(location.search).get('mode');
  const initialMode = file || mode === 'shelf' ? 'shelf' : mode === 'barcode' || mode === 'ocr' ? mode : 'auto';
  const batchMode = preferences.batchModeDefault;

  useEffect(() => {
    // A shortcut press belongs to the current camera session. A later
    // launch must start in the mode selected on the start screen.
    if (start) setShelfRequest(0);
    else setPhoto(null);
  }, [start]);

  useEffect(() => {
    if (location.pathname !== '/scan') return;
    const params = new URLSearchParams(location.search);
    if (params.get('focus') !== 'isbn') return;
    isbnFormRef.current?.focus();
    params.delete('focus');
    const search = params.toString();
    navigate({ pathname: '/scan', search: search ? `?${search}` : '' }, { replace: true });
  }, [isbnFormRef, location.pathname, location.search, navigate]);

  const manual = (
    <ManualIsbnForm ref={isbnFormRef} disabled={loading} onActiveChange={onIsbnActiveChange}
      onSubmit={(isbn, options) => { void onScan(isbn, options); }} />
  );
  const batch = (
    <button type="button" className={s.batch} aria-pressed={batchMode}
      onClick={() => updatePreferences({ batchModeDefault: !batchMode })}
      title="Keep scanning after each single-book add">
      <Layers size={17} aria-hidden /> {batchMode ? 'Batch mode on' : 'Batch add'}
      <span className={s.switch} aria-hidden="true"><i /></span>
    </button>
  );
  const feedback = (
    <>
      {recentAdd && (
        <div className={s.success} role="status" aria-live="polite">
          <Check size={18} aria-hidden />
          <strong>Added {recentAdd.title}</strong>
          <button type="button" onClick={onDismissRecentAdd}>Scan another</button>
          <Link to={`/library?isbn=${encodeURIComponent(recentAdd.isbn)}`}>View</Link>
        </div>
      )}
      {error && <div className={s.error} role="alert"><AlertCircle size={19} /><span>{error}</span></div>}
    </>
  );

  if (start && !file) {
    return (
      <ScanStart
        online={online}
        onPhoto={setPhoto}
        batch={batch}
        manual={manual}
        feedback={feedback}
        loading={loading}
        shelfTag={<ScanShelfTag />}
      />
    );
  }

  const exit = file ? () => setPhoto(null) :
    location.state?.returnOnShelfExit ? () => navigate(-1) : undefined;
  return (
    <div className={s.capture} data-page="capture">
      <ScanShelfTag />
      {!file && (
        <div className={s.captureTop}>
          <Link className={s.returnLink} to="/" aria-label="All scan options"><ArrowLeft size={20} aria-hidden /></Link>
          <button type="button" className={s.liveShortcut} disabled={loading}
            onClick={() => setShelfRequest(request => request + 1)}>
            <Scan size={18} aria-hidden /> Live shelf
          </button>
          {batch}
          <div className={s.captureManual}>{manual}</div>
        </div>
      )}
      {feedback}
      <Suspense fallback={<RouteFallback />}>
        <Scanner initialMode={initialMode} shelfRequest={shelfRequest} shelfFile={file} onExitShelf={exit}
          onScan={onScan} onPhotoCapture={onPhotoCapture} isScanning={loading}
          batchMode={batchMode} liveScanPaused={isbnEntryActive}
          onNeedManualIsbn={() => isbnFormRef.current?.focus()}
          onEditIsbn={(isbn) => isbnFormRef.current?.setValue(isbn)}
          onOpenSupport={() => openPublicPage('support')} onOpenPrivacy={() => openPublicPage('privacy')}
          onViewLibrary={(isbn) => navigate(isbn ? `/library?isbn=${encodeURIComponent(isbn)}` : '/library')}
          onShelfImport={onShelfImport} onLiveAutoAdd={onLiveAutoAdd} onUndoLiveAdd={onUndoLiveAdd} />
      </Suspense>
    </div>
  );
}
