import { expect, test } from '@playwright/test';
import { openReturningApp, switchView } from './helpers';

test.use({ hasTouch: true, viewport: { width: 1280, height: 800 } });
for (const gesture of ['板外松手', '按键取消', '短划滚动', '长按换象限'] as const) {
  test('四象限边界 · ' + gesture, async ({ page }, info) => {
    await openReturningApp(page);
    const input = page.getByTestId('capture-input');
    await input.fill('整理草稿');
    await input.press('Enter');
    await expect(page.getByTestId('task-list')).toContainText('整理草稿');
    await switchView(page, '四象限');
    const from = page.getByTestId('quadrant-cell-4');
    const to = page.getByTestId('quadrant-cell-1');
    const row = from.locator('[data-testid^=quadrant-row-]').first();
    await expect(row).toBeVisible();
    const box = (await row.boundingBox())!;
    const target = (await to.boundingBox())!;
    const x = Math.round(box.x + box.width / 2),
      y = Math.round(box.y + box.height / 2);
    const dx = Math.round(target.x + target.width / 2),
      dy = Math.round(target.y + target.height / 2);
    const preview = page.getByTestId('quadrant-drag-overlay');
    if (gesture === '板外松手' || gesture === '按键取消') {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(dx, dy, { steps: 12 });
      await expect(preview).toBeVisible();
      if (gesture === '板外松手') await page.mouse.move(6, 6, { steps: 8 });
      else await page.keyboard.press('Escape');
      await page.mouse.up();
    } else {
      const client = await page.context().newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', a = x, b = y) =>
        client.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x: a, y: b }],
        });
      await touch('touchStart');
      if (gesture === '长按换象限') await expect(preview).toBeVisible({ timeout: 1500 });
      else await touch('touchMove', x, y - 16);
      await touch('touchMove', dx, dy);
      await page.waitForTimeout(100);
      if (gesture === '短划滚动') await expect(preview).toBeHidden({ timeout: 600 });
      else await page.screenshot({ path: info.outputPath('touch.png') });
      await touch('touchEnd');
    }
    await expect(preview).toHaveCount(0);
    if (gesture === '长按换象限') {
      await expect(to).toContainText('整理草稿');
      await page.getByTestId('quadrant-drop-undo').click();
    } else await expect(page.getByTestId('quadrant-drop-undo')).toHaveCount(0, { timeout: 900 });
    await expect(from).toContainText('整理草稿');
    await expect(to).not.toContainText('整理草稿');
  });
}
