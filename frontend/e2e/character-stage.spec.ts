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
  { name: 'phone', width: 393, height: 852, rail: true },
  { name: 'phone-473', width: 473, height: 1024, rail: true },
  { name: 'tablet', width: 768, height: 1024, rail: true },
  { name: 'desktop', width: 1280, height: 800, rail: false },
] as const;

type Box = { x: number; y: number; width: number; height: number };

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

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
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(box!.x).toBeLessThan(24);

      if (viewport.rail) {
        expect(box!.width).toBeGreaterThan(viewport.width * 0.22);
        expect(box!.width).toBeLessThan(viewport.width * 0.42);
        expect(box!.height).toBeGreaterThan(viewport.height * 0.35);
        expect(box!.x + box!.width).toBeLessThan(viewport.width * 0.5);
      } else {
        expect(box!.width).toBeGreaterThan(320);
        expect(box!.height).toBeGreaterThan(320);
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

    test('level card stays off the canvas and the stage stays put while scrolling', async ({ page }) => {
      const canvas = page.locator('[data-testid="character-canvas"]');
      const card = page.locator('[data-testid="character-level-card"]');
      const controls = page.locator('[data-testid="character-view-controls"]');
      await expect(canvas).toBeVisible();
      await expect(card).toBeVisible();

      const before = await canvas.boundingBox();
      const cardBox = await card.boundingBox();
      const controlBox = await controls.boundingBox();
      expect(before).not.toBeNull();
      expect(cardBox).not.toBeNull();
      expect(controlBox).not.toBeNull();
      expect(overlaps(cardBox!, before!)).toBe(false);

      const figure: Box = {
        x: before!.x + before!.width * 0.18,
        y: before!.y + before!.height * 0.08,
        width: before!.width * 0.64,
        height: before!.height * 0.84,
      };
      expect(overlaps(controlBox!, figure)).toBe(false);

      await page.evaluate(() => window.scrollTo(0, 900));
      await page.waitForTimeout(100);

      const after = await canvas.boundingBox();
      const cardAfter = await card.boundingBox();
      expect(after).not.toBeNull();
      expect(cardAfter).not.toBeNull();
      expect(after!.y).toBeGreaterThanOrEqual(0);
      expect(after!.y).toBeLessThan(viewport.width <= 600 ? 160 : 100);
      expect(after!.y + after!.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(overlaps(cardAfter!, after!)).toBe(false);
      if (viewport.rail) {
        // Sticky can settle by a few pixels once the header sticks. A scroll-away is hundreds.
        expect(Math.abs(after!.y - before!.y)).toBeLessThan(16);
      }
    });

    test('gear toggle is on the stage and the canvas has a drawing buffer', async ({ page }) => {
      const toggle = page.locator('[data-testid="gear-toggle"]');
      const canvas = page.locator('[data-testid="character-canvas"]');
      await expect(toggle).toBeVisible();
      await expect(canvas).toBeVisible();

      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(80);
      expect(box!.height).toBeGreaterThan(120);
      const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
      expect(buffer.w).toBeGreaterThan(80);
      expect(buffer.h).toBeGreaterThan(120);

      // Phone 473 and desktop 1280 are the widths the stage has to keep painting.
      if (viewport.width === 473 || viewport.width === 1280) {
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
      }

      await toggle.click();
      await expect(page.locator('[data-testid="gear-group-armor"]')).toBeVisible();
      await expect(page.locator('[data-testid="gear-group-weapon"]')).toBeVisible();
      await expect(page.locator('[data-testid="gear-slot-helm"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-pauldron_L"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-pauldron_R"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-cuirass"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-sword"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-shield"]')).toBeChecked();
    });

    test('full plate set paints in idle and combat', async ({ page }) => {
      test.skip(viewport.width !== 473 && viewport.width !== 1280, 'reference widths only');
      const canvas = page.locator('[data-testid="character-canvas"]');
      await expect(canvas).toHaveAttribute('data-model-state', 'ready', { timeout: 45_000 });
      await page.waitForTimeout(900);

      const fs = await import('node:fs');
      const path = await import('node:path');
      const dir = fs.existsSync('/opt/cursor/artifacts')
        ? '/opt/cursor/artifacts'
        : path.join(process.cwd(), 'test-results', 'plate');
      fs.mkdirSync(dir, { recursive: true });
      const width = viewport.width === 473 ? 'phone-473' : 'desktop-1280';
      await canvas.screenshot({ path: path.join(dir, `plate-idle-${width}.png`) });

      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('play-animation', {
          detail: { name: 'combat', loop: true },
        }));
      });
      await page.waitForTimeout(1400);
      await canvas.screenshot({ path: path.join(dir, `plate-combat-${width}.png`) });
      const buffer = await canvas.evaluate((el: HTMLCanvasElement) => ({ w: el.width, h: el.height }));
      expect(buffer.w).toBeGreaterThan(80);
      expect(buffer.h).toBeGreaterThan(120);
    });
  });
}
