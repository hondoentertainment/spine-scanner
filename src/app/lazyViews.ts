import { lazy } from 'react';

export const ScanView = lazy(() => import('../views/ScanView.tsx'));
export const LibraryList = lazy(() => import('../components/LibraryList.tsx'));
export const HomeFeed = lazy(() => import('../components/HomeFeed.tsx'));
export const RecommendationsView = lazy(() => import('../components/RecommendationsView.tsx'));
export const DataManagement = lazy(() => import('../components/DataManagement.tsx'));
export const ProfileSettings = lazy(() => import('../components/ProfileSettings.tsx'));
export const PasswordReset = lazy(() => import('../components/PasswordReset.tsx'));
export const WantToReadPage = lazy(() => import('../components/WantToReadPage.tsx'));
export const ReadingCalendarPage = lazy(() => import('../components/ReadingCalendarPage.tsx'));
export const PublicSharePage = lazy(() => import('../components/PublicSharePage.tsx'));
export const FriendsShelvesPage = lazy(() => import('../components/FriendsShelvesPage.tsx'));
export const ReadingStatsPage = lazy(() => import('../components/ReadingStatsPage.tsx'));
export const SeriesShelfPage = lazy(() => import('../components/SeriesShelfPage.tsx'));

export const preloadScanView = () => import('../views/ScanView.tsx');
export const preloadScanner = () => import('../components/Scanner.tsx');
export const preloadLibrary = () => import('../components/LibraryList.tsx');
export const preloadHome = () => import('../components/HomeFeed.tsx');
export const preloadData = () => import('../components/DataManagement.tsx');
export const preloadProfile = () => import('../components/ProfileSettings.tsx');
export const preloadCalendar = () => import('../components/ReadingCalendarPage.tsx');
