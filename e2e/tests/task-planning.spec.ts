import { test, expect, type Page } from '@playwright/test';
import { openReturningApp, switchView } from './helpers';

async function setup(page: Page) {
  await page.clock.install({ time: new Date('2026-12-16T09:02:00+08:00') });
  await openReturningApp(page);
  const input = page.getByTestId('capture-input');
  return async (title: string) => {
    await input.fill(title);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  };
}

test('今天给出下一步，接受、撤销、刷新和时间线共用同一项排期', async ({ page }, info) => {
  const add = await setup(page);
  const id = (name: string) => page.getByTestId(name);
  await add('准备产品演示');
  await add('整理访谈反馈');
  await id('nav-scope-today').click();
  await expect(id('plan-next')).toContainText('09:05–09:35');
  await id('plan-next').click();
  await expect(id('plan-current')).toHaveCount(0);
  await id('plan-duration').click();
  await page.getByRole('option', { name: '45 分钟' }).click();
  await expect(id('plan-slot')).toContainText('09:05–09:50');
  await expect(id('plan-next')).toContainText('09:05–09:50');
  await page.screenshot({ path: info.outputPath('today.png') });
  await id('plan-accept').click();
  await expect(id('plan-current')).toContainText('09:05–09:50');
  await expect(id('plan-next')).toContainText('09:50–10:20');
  await id('plan-undo').click();
  await expect(id('plan-current')).toHaveCount(0);
  await expect(id('plan-next')).toContainText('09:05–09:35');
  await id('plan-accept').click();
  await page.reload();
  await switchView(page, '时间线');
  await expect(page.locator('[data-testid^="timeline-bar-"]')).toHaveCount(1);
  await expect(id('plan-next')).toContainText('09:35–10:05');
  await page.screenshot({ path: info.outputPath('timeline.png') });
});

test('前置任务未完成时禁止排期，完成后出现建议和相关记录', async ({ page }, info) => {
  const add = await setup(page);
  const id = (name: string) => page.getByTestId(name);
  const list = id('task-list');
  await add('确认定稿');
  await add('发布客户案例');
  await list.getByText('发布客户案例', { exact: true }).first().click();
  await id('task-detail-subtask-trigger').click();
  await id('plan-dependency-picker').selectOption({ label: '确认定稿' });
  await expect(id('task-note-input')).toHaveValue('依赖：确认定稿');
  await expect(id('plan-dependency')).toContainText('先完成');
  await expect(id('plan-accept')).toHaveCount(0);
  const row = page.locator('[data-testid^="task-draggable-"]').filter({ has: page.getByText('确认定稿', { exact: true }) }).first();
  await row.locator('[role="checkbox"]').first().click({ timeout: 3500 });
  await expect(id('plan-dependency')).toContainText('已完成');
  await expect(id('plan-accept')).toBeVisible();
  await page.screenshot({ path: info.outputPath('dependency.png') });
});

test('窄屏从建议打开任务，排期后返回原来的今天视图', async ({ page }, info) => {
  const add = await setup(page);
  await add('修订产品演示方案');
  await page.getByTestId('nav-scope-today').click();
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByTestId('plan-next').click();
  await expect(page.getByTestId('plan-accept')).toBeVisible();
  const duration = page.getByTestId('plan-duration');
  await duration.click();
  await page.getByRole('option', { name: '45 分钟' }).click();
  await expect(duration).toHaveText('45 分钟');
  await expect(page.getByTestId('plan-slot')).toContainText('09:05–09:50');
  await page.screenshot({ path: info.outputPath('narrow.png') });
  await duration.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.screenshot({ path: info.outputPath('dropdown.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(duration).toBeFocused();
  await expect(page.getByTestId('plan-accept')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  for (const name of ['plan-slot', 'plan-duration']) {
    const button = page.getByTestId(name);
    const rect = (await button.boundingBox())!;
    const icon = (await button.locator('svg').boundingBox())!;
    expect(rect.height).toBe(44);
    expect(rect.x + rect.width - icon.x - icon.width).toBeCloseTo(12, 0);
    expect(await button.locator('span').first().evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByTestId('plan-accept').click();
  await expect(page.getByTestId('plan-current')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('plan-booked')).toBeVisible();
});

test('时间线采用建议有确认步骤，手工重叠后可从冲突改期', async ({ page }, info) => {
  const add = await setup(page);
  await add('核对交付内容');
  await add('准备演示视频');
  await switchView(page, '时间线');
  const id = (name: string) => page.getByTestId(name);
  const schedule = page.locator('[data-testid^="timeline-schedule-"]');
  await schedule.first().click();
  await id('board-use-slot').click();
  await expect(page.locator('#board-date')).toHaveValue('2026-12-16T09:05');
  await expect(page.locator('#board-duration')).toHaveValue('30');
  await id('board-save').click();
  await schedule.first().click();
  await page.locator('#board-date').fill('2026-12-16T09:15');
  await page.locator('#board-duration').fill('45');
  await id('board-save').click();
  await id('plan-conflict').click();
  await expect(id('plan-warning')).toContainText('重叠');
  await page.screenshot({ path: info.outputPath('conflict.png') });
  await id('plan-accept').click();
  await expect(id('plan-conflict')).toHaveCount(0);
  await expect(id('plan-warning')).toHaveCount(0);
  await id('plan-undo').click();
  await expect(id('plan-warning')).toBeVisible();
});
