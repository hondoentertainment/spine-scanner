import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PROFILE_STORAGE_KEY = 'spine-scanner-preferences';

const ROUTES: Array<{ name: string; path: string }> = [
  { name: 'scan start', path: './' },
  { name: 'reading', path: './home' },
  { name: 'wishlist', path: './want' },
  { name: 'library', path: './library' },
  { name: 'data', path: './data' },
  { name: 'profile', path: './profile' },
  { name: 'recommendations', path: './recommendations' },
  { name: 'stats', path: './stats' },
  { name: 'series', path: './series' },
];

async function seedOnboarding(page: Page) {
  await page.addInitScript(
    ({ key }) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({ state: { preferences: { onboardingCompleted: true } }, version: 0 }),
      );
    },
    { key: PROFILE_STORAGE_KEY },
  );
}

test.describe('Accessibility (axe-core)', () => {
  for (const route of ROUTES) {
    test(`${route.name} has no critical a11y violations`, async ({ page }) => {
      await seedOnboarding(page);
      await page.goto(route.path);
      await page.waitForLoadState('networkidle').catch(() => undefined);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();

      const critical = results.violations.filter((v) => v.impact === 'critical');
      const serious = results.violations.filter((v) => v.impact === 'serious');

      if (route.name === 'data') {
        const contrast = serious.filter((v) => v.id === 'color-contrast');
        expect(
          contrast.flatMap((v) => v.nodes).length,
          contrast.length
            ? `color-contrast on data:\n${contrast
                .flatMap((v) => v.nodes.map((node) => `  - ${node.target.join(' ')} ${node.failureSummary ?? ''}`))
                .join('\n')}`
            : undefined,
        ).toBe(0);
        // A fast transition can finish before axe samples it. Check both
        // entering and leaving tabs for a foreground/background crossfade.
        const tabs = page.getByRole('tab');
        await tabs.evaluateAll(elements => {
          for (const tab of elements) {
            tab.addEventListener('transitionrun', event => {
              const property = (event as TransitionEvent).propertyName;
              if (event.target === tab && ['color', 'background-color'].includes(property)) {
                tab.setAttribute('data-contrast-transition', property);
              }
            });
          }
        });
        for (const tabName of ['Import', 'Maintain']) {
          await page.getByRole('tab', { name: tabName }).click();
          const tabResults = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(await page.locator('[data-contrast-transition]').count()).toBe(0);
          const tabContrast = tabResults.violations.filter((v) => v.id === 'color-contrast' && v.impact === 'serious');
          expect(
            tabContrast.flatMap((v) => v.nodes).length,
            tabContrast.length
              ? `color-contrast on data ${tabName}:\n${tabContrast
                  .flatMap((v) => v.nodes.map((node) => `  - ${node.target.join(' ')}`))
                  .join('\n')}`
              : undefined,
          ).toBe(0);
        }
      }

      // Non-blocking signal so the gate can be tightened over time without breaking CI today.
      if (serious.length > 0) {
        console.warn(`[a11y] ${route.name}: ${serious.length} serious violation(s)`);
        for (const v of serious) {
          console.warn(`  - ${v.id}: ${v.help} (${v.nodes.length} node${v.nodes.length === 1 ? '' : 's'})`);
        }
      }

      expect(
        critical,
        critical.length
          ? `Critical a11y violations on ${route.name}:\n${critical
              .map((v) => `  - ${v.id}: ${v.help}`)
              .join('\n')}`
          : undefined,
      ).toEqual([]);
    });
  }
});
