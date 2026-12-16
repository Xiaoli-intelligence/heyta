import { expect, test, type Page } from '@playwright/test';
import { openReturningApp, switchView } from './helpers';

async function setup(page: Page) {
  await page.clock.install({ time: new Date('2026-12-16T09:02:00+08:00') });
  await openReturningApp(page);
  const id = (s: string) => page.getByTestId(s);
  const row = (text: string) => id('task-list').getByText(text, { exact: true }).first();
  for (const title of ['整理资料', '准备演示']) {
    await id('capture-input').fill(title);
    await id('capture-input').press('Enter');
    await expect(row(title)).toBeVisible();
  }
  return { id, row };
}

test('菜单目标与正在浏览的详情独立，跨行设优先级和删除可撤销', async ({ page }, info) => {
  const { id, row } = await setup(page);
  await row('整理资料').click();
  const open = () => row('准备演示').click({ button: 'right' });
  await open();
  await page.mouse.move(5, 5);
  await expect(id('task-row-menu')).toContainText('准备演示');
  await expect(id('task-detail-title')).toContainText('整理资料');
  await expect(page.locator('[data-task-context="active"]')).toContainText('准备演示');
  const target = page.locator('[data-task-context="active"]');
  await expect(target).toHaveCSS('box-shadow', 'none');
  await expect(target).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.screenshot({ path: info.outputPath('actions.png') });
  await id('task-action-priority-high').click();
  await expect(id('task-row-menu')).toHaveCount(0);
  await expect(id('task-priority-select')).toHaveValue('0');
  await open();
  await expect(id('task-action-priority-high')).toHaveAttribute('aria-checked', 'true');
  await id('task-row-menu-delete').click();
  await expect(row('准备演示')).toHaveCount(0);
  await expect(id('task-detail-title')).toContainText('整理资料');
  await id('bulk-undo-action').click();
  await expect(row('准备演示')).toBeVisible();
  await page.reload();
  await open();
  await expect(id('task-action-priority-high')).toHaveAttribute('aria-checked', 'true');
});

test('从任务键盘唤起，方向键展开，搜索与 Esc 逐层返回', async ({ page }, info) => {
  const { id, row } = await setup(page);
  const opener = row('整理资料').locator('xpath=ancestor::*[starts-with(@data-testid,"task-row-")][1]');
  await opener.focus();
  await page.keyboard.press('Shift+F10');
  await expect(id('task-row-menu')).toBeVisible();
  await id('task-action-tags').focus();
  await page.keyboard.press('ArrowRight');
  await expect(id('task-tag-search')).toBeFocused();
  await id('task-tag-search').fill('产品');
  await page.keyboard.press('ArrowLeft');
  await expect(id('task-tag-search')).toBeFocused();
  await page.screenshot({ path: info.outputPath('tags.png') });
  await page.keyboard.press('Escape');
  await expect(id('task-action-tags')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('窄屏详情内的更多可命中，返回时焦点不穿过详情', async ({ page }, info) => {
  const { id, row } = await setup(page);
  await page.setViewportSize({ width: 375, height: 740 });
  await row('准备演示').click();
  await id('task-detail-more').click();
  const menu = id('task-row-menu');
  await expect(menu).toBeVisible();
  await page.screenshot({ path: info.outputPath('mobile-actions.png') });
  for (const button of await menu.getByRole('menuitem').all()) {
    await button.scrollIntoViewIfNeeded();
    expect(await button.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
  }
  await id('task-action-tags').click();
  await expect(id('task-tag-search')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(id('task-action-tags')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(id('task-detail-more')).toBeFocused();
  await expect(id('task-detail-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(id('task-detail-dialog')).toHaveCount(0);
});

test('就地排期、撤销、放弃并恢复，原任务仍可打开', async ({ page }) => {
  const { id, row } = await setup(page);
  const open = () => row('整理资料').click({ button: 'right' });
  await open();
  await expect(id('task-action-schedule')).toContainText('09:05–09:35');
  await id('task-action-schedule').click();
  await expect(id('bulk-undo-action')).toBeVisible();
  await open();
  await expect(id('task-action-schedule')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await id('bulk-undo-action').click();
  await open();
  await expect(id('task-action-schedule')).toBeVisible();
  await id('task-row-menu-abandon').click();
  await expect(row('整理资料')).toHaveCount(0);
  await id('bulk-undo-action').click();
  await expect(row('整理资料')).toBeVisible();
  await switchView(page, '时间线');
  await page.locator('[data-testid^="timeline-lane-title-"]').filter({ hasText: '整理资料' }).first().click({button: 'right'});
  await expect(id('task-row-menu')).toContainText('整理资料');
});

test('触屏长按打开原任务菜单，滑动和短按不会误开', async ({ page }) => {
  const { id, row } = await setup(page);
  await page.setViewportSize({ width: 375, height: 740 });
  const target = row('准备演示');
  const touch = { pointerType: 'touch', pointerId: 3, isPrimary: true, clientX: 110, clientY: 220, bubbles: true };
  await target.dispatchEvent('pointerdown', touch);
  await target.dispatchEvent('pointermove', { ...touch, clientY: 290 });
  await page.clock.runFor(600);
  await target.dispatchEvent('pointerup', touch);
  await expect(id('task-row-menu')).toHaveCount(0);
  await target.dispatchEvent('pointerdown', touch);
  await page.clock.runFor(600);
  await target.dispatchEvent('pointerup', touch);
  await expect(id('task-row-menu')).toContainText('准备演示');
  await expect(id('task-detail-dialog')).toHaveCount(0);
  await id('task-action-priority-medium').click();
  await expect(id('task-row-menu')).toHaveCount(0);
  await target.click();
  await expect(id('task-priority-select')).toHaveValue('2');
});
