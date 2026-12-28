import { BookOpen, Cloud, Library, ScanLine } from 'lucide-react';
import type { ReactNode } from 'react';

export interface OnboardingStep {
  id: string;
  title: string;
  body: string;
  accent: string;
  icon: ReactNode;
  /**
   * Optional CSS selector identifying the UI element this step describes.
   * Reserved for a future spotlight effect; currently informational only.
   */
  highlightSelector?: string;
  ctaLabel?: string;
  onCta?: () => void;
}

/**
 * Optional four-step guide opened from the header.
 * Steps: Welcome -> Scan -> Organize -> Sync (optional).
 */
export const DEFAULT_ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to SpineScanner',
    body: 'Start with a live shelf, scan one book, or upload a photo. You can also enter an ISBN by hand.',
    accent: '#cb9a31',
    icon: <BookOpen size={20} />,
  },
  {
    id: 'scan',
    title: 'Frame a row of books',
    body: 'Hold still until the spines are numbered. Tap a row to focus, then tap a book to see the text. Review your matches before adding them.',
    accent: '#f59e0b',
    icon: <ScanLine size={20} />,
    highlightSelector: '[data-tour="scan-nav"]',
    ctaLabel: 'Open scanner',
  },
  {
    id: 'organize',
    title: 'Track your reading',
    body: 'Mark books as Reading, Read, or DNF. Add custom shelves. Track reading streaks and your Year in Books.',
    accent: '#469889',
    icon: <Library size={20} />,
    highlightSelector: '[data-tour="library-nav"]',
    ctaLabel: 'See library',
  },
  {
    id: 'sync',
    title: 'Sync across devices',
    body: "Books are saved on this device. Sign in from Profile to sync across devices, or export a backup to keep a copy.",
    accent: '#22c55e',
    icon: <Cloud size={20} />,
    highlightSelector: '[data-tour="profile-nav"]',
  },
];
