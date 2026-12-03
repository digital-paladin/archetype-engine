/**
 * Phone-width training check-in.
 * Opt-in: PLAYWRIGHT_MOCK_API=1 and a local ng serve.
 * The deployed suite skips this file so it cannot write a real check-in.
 */

import { test, expect } from '@playwright/test';

const CHECKIN = {
  success: true,
  date: '2026-11-30',
  questKey: 'grokbot-daily-2026-11-30-training-checkin',
  protein: { totalGrams: 74, floorGrams: 124, remainingGrams: 50, entryCount: 2 },
  proteinFloor: { grams: 124, source: 'default' },
  checkin: null,
  quest: {
    found: true,
    objectiveDone: false,
    cleared: false,
    awaitingClear: false,
    storedXpReward: { Sage: 5 },
    xpApplied: [],
  },
  linkedBodyStatus: [],
};

test('submits a no-session check-in at phone width', async ({ page }) => {
  test.skip(process.env['PLAYWRIGHT_MOCK_API'] !== '1', 'Local mock only. This must not write a check-in on the deployed app.');

  let posted: Record<string, unknown> | null = null;
  await page.addInitScript(() => {
    localStorage.setItem('auth_token', 'playwright-checkin');
    localStorage.setItem('refresh_token', 'playwright-refresh');
  });
  await page.route('**/api/**', async route => {
    const url = route.request().url();
    const method = route.request().method();
    if (url.includes('/api/auth/verify')) {
      await route.fulfill({ json: { success: true } });
      return;
    }
    if (url.includes('/api/system/training-checkin') && method === 'GET') {
      await route.fulfill({ json: CHECKIN });
      return;
    }
    if (url.includes('/api/system/training-checkin') && method === 'POST') {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 201,
        json: {
          ...CHECKIN,
          created: true,
          checkin: {
            noSession: true,
            trained: false,
            pain: { current: { wrist: 1, elbow: 2, foot: 0 } },
            hardSession: null,
          },
          quest: { ...CHECKIN.quest, objectiveDone: true, awaitingClear: true },
        },
      });
      return;
    }
    if (url.includes('/api/system/quests')) {
      await route.fulfill({ json: { success: true, quests: [] } });
      return;
    }
    if (url.includes('/api/quests/')) {
      await route.fulfill({ json: [] });
      return;
    }
    await route.fulfill({ json: { success: false } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard');
  await expect(page.locator('.eso-tab-bar')).toBeVisible({ timeout: 20_000 });

  const health = page.locator('.eso-tab-bar .eso-tab').filter({
    has: page.locator('.eso-tab-label', { hasText: /^Health$/ }),
  });
  await health.click();

  const form = page.getByTestId('training-checkin');
  await expect(form).toBeVisible();
  await expect(page.getByTestId('protein-summary')).toContainText('74 g logged');
  await expect(page.getByTestId('protein-summary')).toContainText('50 g to go');
  await expect(page.getByTestId('hard-session')).not.toHaveAttribute('open');
  expect(page.viewportSize()?.width).toBeLessThanOrEqual(400);

  const box = await form.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(390);

  await page.getByTestId('no-session').check();
  await page.getByTestId('pain-wrist-current').fill('1');
  await page.getByTestId('pain-elbow-current').fill('2');
  await page.getByTestId('pain-foot-current').fill('0');
  await page.getByTestId('checkin-submit').click();

  await expect(page.getByTestId('checkin-success')).toContainText('Sage +5');
  expect(posted).toMatchObject({
    noSession: true,
    trained: false,
    pain: { current: { wrist: 1, elbow: 2, foot: 0 } },
  });
  expect(posted).not.toHaveProperty('proteinGrams');
  expect(posted).not.toHaveProperty('steps');
  expect(posted).not.toHaveProperty('sleep');
});
