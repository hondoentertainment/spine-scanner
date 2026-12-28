import { Suspense, lazy } from 'react';
import type { RefObject } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import PublicInfoPage from '../components/PublicInfoPage.tsx';
import type { PublicPage } from '../components/PublicInfoPage.tsx';
import type { ManualIsbnFormHandle } from '../components/ManualIsbnForm.tsx';
import type { LiveAutoAddRequest, LiveAutoAddResult, ScanHandlerResult, ScanRequestOptions } from '../hooks/useScanCapture.ts';
import type { ShelfReviewItem } from '../shelf/types.ts';
import type { SupportDiagnosticsSnapshot } from '../utils/supportDiagnostics.ts';
import LibraryRoute from '../views/LibraryRoute.tsx';
import RouteFallback from './RouteFallback.tsx';
import { DataManagement, FriendsShelvesPage, HomeFeed, ProfileSettings, PublicSharePage, ReadingStatsPage, RecommendationsView, ScanView, SeriesShelfPage, WantToReadPage } from './lazyViews.ts';
import { SUPPORT_EMAIL, type MainPath } from './publicPages.ts';
import { ReadingCalendarPage } from './lazyViews.ts';

const ChatGptConsent = lazy(() => import('../views/ChatGptConsent.tsx'));

type AppRoutesProps = {
  diagnostics: SupportDiagnosticsSnapshot;
  onClosePublic: () => void;
  onGuide: () => void;
  online: boolean;
  isbnFormRef: RefObject<ManualIsbnFormHandle | null>;
  loading: boolean;
  scanError: string | null;
  isbnEntryActive: boolean;
  onIsbnActiveChange: (active: boolean) => void;
  recentAdd: { title: string; isbn: string } | null;
  onDismissRecentAdd: () => void;
  onScan: (isbn: string, options?: ScanRequestOptions) => Promise<ScanHandlerResult> | ScanHandlerResult;
  onPhotoCapture: (imageDataUrl: string) => void;
  onShelfImport: (items: ShelfReviewItem[]) => boolean;
  onLiveAutoAdd?: (request: LiveAutoAddRequest) => Promise<LiveAutoAddResult>;
  onUndoLiveAdd?: (bookId: string) => void;
  goToMain: (path: MainPath, announcement: string) => void;
  openPublicPage: (page: PublicPage) => void;
};

export default function AppRoutes({
  diagnostics,
  onClosePublic,
  onGuide,
  online,
  isbnFormRef,
  loading,
  scanError,
  isbnEntryActive,
  onIsbnActiveChange,
  recentAdd,
  onDismissRecentAdd,
  onScan,
  onPhotoCapture,
  onShelfImport,
  onLiveAutoAdd,
  onUndoLiveAdd,
  goToMain,
  openPublicPage,
}: AppRoutesProps) {
  const capture = (
    <ErrorBoundary>
      <Suspense fallback={<RouteFallback />}>
        <ScanView
          online={online}
          isbnFormRef={isbnFormRef}
          loading={loading}
          error={scanError}
          isbnEntryActive={isbnEntryActive}
          onIsbnActiveChange={onIsbnActiveChange}
          recentAdd={recentAdd}
          onDismissRecentAdd={onDismissRecentAdd}
          onScan={onScan}
          onPhotoCapture={onPhotoCapture}
          onShelfImport={onShelfImport}
          onLiveAutoAdd={onLiveAutoAdd}
          onUndoLiveAdd={onUndoLiveAdd}
          openPublicPage={openPublicPage}
        />
      </Suspense>
    </ErrorBoundary>
  );
  return (
    <Routes>
      <Route path="/" element={capture} />
      <Route path="/scan" element={capture} />
      <Route path="/oauth/spine-chatgpt" element={<Suspense fallback={<RouteFallback />}><ChatGptConsent /></Suspense>} />
      <Route
        path="/about"
        element={(
          <PublicInfoPage
            page="about"
            supportEmail={SUPPORT_EMAIL}
            diagnostics={null}
            onClose={onClosePublic}
          />
        )}
      />
      <Route
        path="/privacy"
        element={(
          <PublicInfoPage
            page="privacy"
            supportEmail={SUPPORT_EMAIL}
            diagnostics={null}
            onClose={onClosePublic}
          />
        )}
      />
      <Route
        path="/terms"
        element={(
          <PublicInfoPage
            page="terms"
            supportEmail={SUPPORT_EMAIL}
            diagnostics={null}
            onClose={onClosePublic}
          />
        )}
      />
      <Route
        path="/support"
        element={(
          <PublicInfoPage
            page="support"
            supportEmail={SUPPORT_EMAIL}
            diagnostics={diagnostics}
            onClose={onClosePublic}
          />
        )}
      />
      <Route
        path="/home"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <HomeFeed />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/want"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <WantToReadPage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/s/:slug"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <PublicSharePage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/friends"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <FriendsShelvesPage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/friends/:slug"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <FriendsShelvesPage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/recommendations"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <RecommendationsView />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/library"
        element={(
          <ErrorBoundary>
            <LibraryRoute onStartScanning={() => goToMain('/scan', 'Scanner view')} />
          </ErrorBoundary>
        )}
      />
      <Route
        path="/stats"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <ReadingStatsPage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/series"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <SeriesShelfPage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/data"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <DataManagement onClose={() => goToMain('/profile', 'Profile view')} />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/profile"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <ProfileSettings inline onGuide={onGuide} />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route
        path="/calendar"
        element={(
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <ReadingCalendarPage />
            </Suspense>
          </ErrorBoundary>
        )}
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
