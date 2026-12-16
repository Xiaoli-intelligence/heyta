import { expect, test, type Page } from '@playwright/test';
import { openReturningApp } from './helpers';

async function setup(page: Page, task: string) {
  await page.clock.install({ time: new Date('2026-12-16T09:02:00+08:00') });
  await page.setViewportSize({ width: 1278, height: 774 });
  await openReturningApp(page);
  const id = (name: string) => page.getByTestId(name);
  const list = id('task-list');
  const input = id('capture-input');
  await input.fill(task);
  await input.press('Enter');
  await expect(input).toHaveValue('');
  const row = list.getByText('准备演示', { exact: true }).first();
  await expect(row).toBeVisible();
  const invoke = async (name: string) => {
    await row.click({ button: 'right' });
    await id('task-action-' + name).click();
  };
  return { id, list, row, invoke };
}

test('移动只改变当前任务，按原筛选移出、在目标清单重现，可移回收集箱', async ({ page }) => {
  const { id, row, invoke } = await setup(page, '准备演示');
  await page.getByRole('button', { name: '新建清单', exact: true }).click();
  await page.locator('#ht-category-create-name').fill('设计评审');
  await page.locator('#ht-category-create-name').press('Enter');
  const projects = page.locator('aside').getByText('设计评审', { exact: true }).first();
  await expect(page.getByRole('heading', { name: '设计评审', exact: true })).toBeVisible();
  await id('nav-scope-all').click();
  await invoke('move');
  await id('task-field-move').getByRole('button', { name: '设计评审' }).click();
  await expect(id('task-row-menu')).toBeHidden();
  await expect(row).toHaveCount(0);
  await projects.click();
  await expect(row).toBeVisible();
  await invoke('move');
  await id('task-move-inbox').click();
  await expect(row).toHaveCount(0);
  await id('nav-scope-all').click();
  await page.reload();
  await expect(row).toBeVisible();
});

test('原地建标签并连选两项，搜索与返回保留原菜单，刷新后详情读到同一选择', async ({ page }, info) => {
  const { id, row, invoke } = await setup(page, '准备演示');
  await invoke('tags');
  const field = id('task-field-tags');
  const search = id('task-tag-search');
  for (const name of ['客户', '资料']) {
    await search.fill(name);
    await id('task-tag-create').click();
    const choice = field.getByRole('checkbox', { name: new RegExp(name) });
    await expect(choice).toBeFocused();
    await choice.check();
    await expect(choice).toBeChecked();
  }
  await search.fill('客');
  await expect(field.getByRole('checkbox')).toHaveCount(1);
  await search.fill('');
  await expect(field.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('task-tags.png') });
  await search.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(id('task-action-tags')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.reload();
  await row.click();
  await id('task-detail-tag-trigger').click();
  const picker = id('task-detail-popover');
  await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await picker.getByRole('checkbox', { name: /资料/ }).uncheck();
  await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(1);
});

test('截止快捷换日保时刻，日历取消不落库，确认后刷新保留', async ({ page }) => {
  const { id, list, invoke } = await setup(page, '今天 16:30 准备演示');
  await invoke('tomorrow');
  await expect(id('task-row-menu')).toBeHidden();
  await expect(list).toContainText('16:30');
  const cell = (day: number) => id('task-field-due').getByRole('button', { name: '12月' + day + '日', exact: true });
  await invoke('due');
  await expect(cell(17)).toHaveAttribute('aria-selected', 'true');
  await expect(id('date-picker-time-input')).toHaveValue('16:30');
  await cell(18).click();
  await page.keyboard.press('Escape');
  await id('task-action-due').click();
  await expect(cell(17)).toHaveAttribute('aria-selected', 'true');
  await cell(18).click();
  await id('task-field-confirm-due').click();
  await expect(id('task-row-menu')).toBeHidden();
  await page.reload();
  await invoke('due');
  await expect(cell(18)).toHaveAttribute('aria-selected', 'true');
  await expect(id('date-picker-time-input')).toHaveValue('16:30');
});

test('窄屏详情里一次提交日期和时刻，关闭菜单后详情仍可操作', async ({ page }, info) => {
  const { id, row } = await setup(page, '准备演示');
  await page.setViewportSize({ width: 375, height: 740 });
  await row.click();
  await id('task-detail-more').click();
  await id('task-action-due').click();
  const panel = id('task-field-due');
  await panel.getByRole('button', { name: '12月18日', exact: true }).click();
  await panel.getByTestId('date-picker-time-input').fill('14:35');
  await expect(panel.getByTestId('date-picker-time-input')).toHaveValue('14:35');
  const rect = await panel.boundingBox();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath('task-due-mobile.png') });
  await id('task-field-confirm-due').click();
  await expect(id('task-row-menu')).toBeHidden();
  await expect(id('task-detail-dialog')).toBeVisible();
  await id('task-detail-due-trigger').click();
  await expect(id('date-picker-time-input')).toHaveValue('14:35');
});
