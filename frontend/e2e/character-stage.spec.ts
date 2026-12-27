/**
 * The paladin stage stays mounted at phone, tablet, and desktop widths.
 * One canvas sits outside the tab switch, so changing panels must not
 * dispose the WebGL context and reload the model.
 *
 * On narrow screens the stage starts as a compact summary so tab content
 * gets the full viewport width. Desktop keeps the two-column layout.
 *
 * Runs against the dev server for this checkout (playwright webServer), not
 * PLAYWRIGHT_BASE_URL. Auth is a stand-in token; /api is mocked.
 */

import { test, expect, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone', width: 393, height: 852, stacked: true },
  { name: 'phone-473', width: 473, height: 1024, stacked: true },
  { name: 'tablet', width: 768, height: 1024, stacked: true },
  { name: 'desktop', width: 1280, height: 800, stacked: false },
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

async function expandCharacterIfStacked(page: Page, stacked: boolean) {
  if (!stacked) return;
  const toggle = page.locator('[data-testid="character-stage-toggle"]');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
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

    test('canvas stays mounted across tab switches', async ({ page }) => {
      const canvas = page.locator('[data-testid="character-canvas"]');
      await expect(canvas).toHaveCount(1);
      await canvas.evaluate((el) => el.setAttribute('data-mounted', 'alive'));

      if (viewport.stacked) {
        await expect(page.locator('[data-testid="character-stage-toggle"]')).toBeVisible();
        await expect(page.locator('[data-testid="context-strip-toggle"]')).toBeVisible();
        const panel = page.locator('.eso-panel-area');
        const panelBox = await panel.boundingBox();
        expect(panelBox).not.toBeNull();
        expect(panelBox!.width).toBeGreaterThan(viewport.width * 0.85);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(overflow).toBeLessThanOrEqual(viewport.width + 1);
      } else {
        await expect(canvas).toBeVisible();
        const box = await canvas.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThan(320);
        expect(box!.height).toBeGreaterThan(320);
      }

      await expandCharacterIfStacked(page, viewport.stacked);
      await expect(canvas).toBeVisible();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      if (viewport.stacked) {
        expect(box!.width).toBeGreaterThan(viewport.width * 0.7);
      }

      for (const label of ['Skills', 'Health', 'Quests']) {
        await tab(page, label).click();
        await expect(page.locator('.eso-tab.eso-tab-active .eso-tab-label')).toHaveText(
          new RegExp(`^${label}$`, 'i'),
          { timeout: 3_000 },
        );
        await expect(canvas).toHaveCount(1);
        await expect(canvas).toHaveAttribute('data-mounted', 'alive');
      }
    });

    test('level card stays off the canvas when the stage is expanded', async ({ page }) => {
      await expandCharacterIfStacked(page, viewport.stacked);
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

      if (!viewport.stacked) {
        await page.evaluate(() => window.scrollTo(0, 900));
        await page.waitForTimeout(100);
        const after = await canvas.boundingBox();
        expect(after).not.toBeNull();
        expect(after!.y).toBeGreaterThanOrEqual(0);
      }
    });

    test('gear toggle is on the stage and the canvas has a drawing buffer', async ({ page }) => {
      await expandCharacterIfStacked(page, viewport.stacked);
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

      if (viewport.width === 473 || viewport.width === 1280) {
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      }

      await toggle.click();
      await expect(page.locator('[data-testid="gear-slot-helm"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-pauldron_L"]')).toBeChecked();
      await expect(page.locator('[data-testid="gear-slot-pauldron_R"]')).toBeChecked();
    });
  });
}
