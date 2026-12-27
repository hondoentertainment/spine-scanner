import { useCallback, useEffect, useState } from 'react';
import type { PublicPage } from '../components/PublicInfoPage.tsx';
import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';

export function useOnboarding(publicPage: PublicPage | null, suppressed = false) {
  const [showOnboarding, setShowOnboarding] = useState(false);
  const { books } = useBookStore();
  const { preferences, updatePreferences } = useProfileStore();

  useEffect(() => {
    if (!preferences.onboardingCompleted && books.length > 0) {
      updatePreferences({ onboardingCompleted: true });
    }
  }, [preferences.onboardingCompleted, books.length, updatePreferences]);

  // Keep scanning available on the first visit. The guide can be replayed
  // from the header at any time, even after a reader has added books.
  useEffect(() => {
    if (publicPage || suppressed) setShowOnboarding(false);
  }, [publicPage, suppressed]);

  const openGuide = useCallback(() => setShowOnboarding(true), []);

  const completeOnboarding = useCallback(() => {
    setShowOnboarding(false);
    updatePreferences({ onboardingCompleted: true });
  }, [updatePreferences]);

  return { showOnboarding, openGuide, completeOnboarding };
}
