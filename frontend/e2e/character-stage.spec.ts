/**
 * The paladin stage stays on screen at phone, tablet, and desktop widths.
 * One canvas is mounted outside the tab switch, so changing panels must not
 * dispose the WebGL context and reload the model.
 *
 * Runs against the dev server for this checkout (playwright webServer), not
 * PLAYWRIGHT_BASE_URL. Auth is a stand-in token; /api is mocked.
 */

import { test, expect, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone', width: 393, height: 852, minHeight: 120, sticky: true },
  { name: 'tablet', width: 768, height: 1024, minHeight: 150, sticky: true },
  { name: 'desktop', width: 1280, height: 800, minHeight: 360, sticky: false },
] as const;

function tab(page: Page, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page.locator('.eso-tab-bar .eso-tab').filter({
    has: page.locator('.eso-tab-label', { hasText: new RegExp(`^${escaped}$`) }),
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`character stage (${viewport.name}, ${viewport.width}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        if (!localStorage.getItem('auth_token')) localStorage.setItem('auth_token', 'e2e-layout-token');
      });
      await page.route('**/api/**', async (route) => {
        const url = route.request().url();
        if (url.includes('/api/auth/verify')) return route.fulfill({ json: { success: true } });
        if (url.includes('/api/quests/')) return route.fulfill({ json: [] });
        return route.fulfill({ json: { success: false } });
      });
      await page.goto('/dashboard');
      await expect(page.locator('.eso-tab-bar')).toBeVisible({ timeout: 20_000 });
    });

    test('canvas stays visible across tab switches and is not remounted', async ({ page }) => {
      const canvas = page.locator('[data-testid="character-canvas"]');
      await expect(canvas).toHaveCount(1);
      await expect(canvas).toBeVisible();

      await canvas.evaluate((el) => el.setAttribute('data-mounted', 'alive'));
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(100);
      expect(box!.height).toBeGreaterThan(viewport.minHeight);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);

      if (!viewport.sticky) {
        expect(box!.x).toBeLessThan(48);
        expect(box!.width).toBeGreaterThan(320);
      }

      for (const label of ['Skills', 'Health', 'Quests']) {
        await tab(page, label).click();
        await expect(page.locator('.eso-tab.eso-tab-active .eso-tab-label')).toHaveText(
          new RegExp(`^${label}$`, 'i'),
          { timeout: 3_000 },
        );
        await expect(canvas).toBeVisible();
        await expect(canvas).toHaveCount(1);
        await expect(canvas).toHaveAttribute('data-mounted', 'alive');
      }
    });

    test('pinned portrait stays on screen while the page scrolls', async ({ page }) => {
      test.skip(!viewport.sticky, 'desktop keeps the model in a fixed left pane');

      const canvas = page.locator('[data-testid="character-canvas"]');
      await expect(canvas).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 900));
      await page.waitForTimeout(100);

      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeLessThan(viewport.width <= 600 ? 150 : 100);
      expect(box!.height).toBeGreaterThan(viewport.minHeight);
      // The portrait does not cover the whole screen, so the page below can scroll.
      expect(box!.height).toBeLessThan(viewport.height * 0.45);
    });
  });
}
