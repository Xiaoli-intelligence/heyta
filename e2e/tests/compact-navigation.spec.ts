import { expect, test } from '@playwright/test';
import { openReturningApp, openSettingsSheet } from './helpers';

test.use({ viewport: { width: 390, height: 850 } });

test('手机只常驻主要目的地，通知和同步从更多进入', async ({ page }) => {
  await openReturningApp(page);
  const nav = page.locator('nav.ht-compact-rail');
  const more = nav.getByTestId('compact-rail-more');
  const sync = page.getByTestId('sync-rail-action');
  const bell = page.getByTestId('inbox-trigger');
  await expect(more).toBeVisible();
  await expect(nav.getByRole('button')).toHaveCount(4);
  await expect(nav.getByTestId('inbox-trigger')).toHaveCount(0);
  await expect(nav.getByTestId('sync-rail-action')).toHaveCount(0);
  await expect(sync).toBeHidden();
  await expect(bell).toBeHidden();
  await more.click();
  await expect(sync).toBeVisible();
  await bell.click();
  await expect(page.getByTestId('inbox-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('inbox-panel')).toBeHidden();
  await expect(bell).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await openSettingsSheet(page);
  await expect(page.getByTestId('settings-sheet')).toBeVisible();
  await expect(sync).toBeHidden();
});
