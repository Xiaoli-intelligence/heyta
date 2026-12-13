import { expect, test } from '@playwright/test';
import { openReturningApp, openSettingsSheet, SETTINGS_SLUGS } from './helpers';

for (const width of [1440, 390]) {
  test('信息架构 · 助手返回今天 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openReturningApp(page);
    await page.getByTestId('nav-scope-today').click();
    await page.setViewportSize({ width, height: 844 });
    await page.getByTestId('rail-assistant').click({ timeout: 4000 });
    await expect(page.locator('.ht-main')).toBeHidden();
    await page.getByTestId('rail-view-tasks').click({ timeout: 4000 });
    await expect(page.locator('.ht-main')).toBeVisible({ timeout: 2500 });
    await expect(page.locator('.ht-main')).toContainText('今天');
    await page.screenshot({ path: info.outputPath('tasks-' + width + '.png') });
  });

  test('信息架构 · 设置目录与跨组定位 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await openReturningApp(page);
    await openSettingsSheet(page);
    const nav = page.locator('.ht-settings__nav');
    const links = nav.getByRole('button');
    expect(await links.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-controls')))).toEqual(
      SETTINGS_SLUGS.map((s) => 'settings-group-' + s),
    );
    for (const slug of SETTINGS_SLUGS) {
      const id = 'settings-group-' + slug;
      const link = nav.locator('[aria-controls="' + id + '"]');
      await link.click();
      await expect(nav.locator('[aria-current=page]')).toHaveAttribute('aria-controls', id);
      await expect(page.locator('.ht-settings__group:visible')).toHaveAttribute('id', id);
      await expect(page.locator('#' + id)).toHaveAccessibleName((await link.innerText()).trim());
      if (slug === 'profile') {
        await page.screenshot({ path: info.outputPath('profile-' + width + '.png') });
        await expect.soft(link).toHaveText('账号与安全', { timeout: 1000 });
      }
    }
    await nav.locator('[aria-controls=settings-group-feature-modules]').click();
    await page.getByTestId('feature-modules-action-calendar').click({ timeout: 4000 });
    const subscriptions = page.getByTestId('calendar-subscriptions-settings');
    await page.screenshot({ path: info.outputPath('calendar-' + width + '.png') });
    await expect(subscriptions).toBeFocused({ timeout: 2000 });
    await expect(subscriptions).toBeInViewport();
    await expect(page.getByTestId('settings-sheet-close')).toBeInViewport({ ratio: 1 });
    if (width === 390) {
      const directory = (await nav.boundingBox())!;
      expect((await subscriptions.boundingBox())!.y).toBeGreaterThanOrEqual(
        directory.y + directory.height - 1,
      );
    }
    await nav.locator('[aria-controls=settings-group-appearance]').click();
    await expect(page.locator('.ht-settings__content')).toHaveJSProperty('scrollTop', 0);
  });
}
