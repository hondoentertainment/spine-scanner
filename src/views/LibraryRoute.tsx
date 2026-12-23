import { Suspense, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import RouteFallback from '../app/RouteFallback.tsx';
import { LibraryList } from '../app/lazyViews.ts';

export default function LibraryRoute({
  onStartScanning,
}: {
  onStartScanning: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const isbn = searchParams.get('isbn');
  const bookId = searchParams.get('id');
  const series = searchParams.get('series');
  const onOpenComplete = useCallback(() => {
    if (!isbn && !bookId) return;
    const next = new URLSearchParams(searchParams);
    next.delete('isbn');
    next.delete('id');
    setSearchParams(next, { replace: true });
  }, [bookId, isbn, searchParams, setSearchParams]);

  return (
    <Suspense fallback={<RouteFallback />}>
      <LibraryList
        onStartScanning={onStartScanning}
        initialOpenIsbn={isbn}
        initialOpenId={bookId}
        onOpenComplete={onOpenComplete}
        initialSeriesFilter={series}
      />
    </Suspense>
  );
}
