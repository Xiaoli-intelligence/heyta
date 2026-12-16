import { expect, test, type Page } from '@playwright/test';
import { openReturningApp, pinChineseUi, switchView } from './helpers';

function task(page: Page, title: string) {
  return page.getByTestId('task-list').getByText(title, { exact: true }).first();
}

async function setup(page: Page) {
  await openReturningApp(page);
  const capture = page.getByTestId('capture-input');
  for (const title of ['准备展会', '校对资料']) {
    await capture.fill(title);
    await capture.press('Enter');
    await expect(task(page, title)).toBeVisible();
  }
}

async function invoke(page: Page, title: string, command: 'focus' | 'copy') {
  await task(page, title).click({ button: 'right' });
  await page.getByTestId('task-action-' + command).click();
}

test('复制右键指向的任务，原件及独立副本在刷新后都保留', async ({ page }) => {
  await setup(page);
  await task(page, '准备展会').click();
  await invoke(page, '校对资料', 'copy');
  await expect(task(page, '校对资料（副本）')).toBeVisible();
  await expect(task(page, '准备展会（副本）')).toHaveCount(0);
  await page.reload();
  await expect(task(page, '校对资料')).toBeVisible();
  await expect(task(page, '校对资料（副本）')).toBeVisible();
  await invoke(page, '校对资料', 'copy');
  await expect(task(page, '校对资料（副本） 2')).toBeVisible();
});

test('任务行进入专注，切换列表不会覆盖暂停中的任务或重启计时', async ({ page }) => {
  await setup(page);
  await task(page, '准备展会').click();
  await invoke(page, '校对资料', 'focus');
  const linked = page.getByTestId('focus-linked-task');
  const primary = page.getByTestId('focus-primary');
  await expect(linked).toHaveText('校对资料');
  await expect(primary).toHaveAccessibleName('暂停专注');
  await primary.click();
  await expect(primary).toHaveAccessibleName('继续专注');
  await switchView(page, '任务');
  await invoke(page, '准备展会', 'focus');
  await expect(page.getByText('已有专注或休息计时，先结束本轮再切换任务。', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('task-row-menu')).toHaveCount(0);
  await invoke(page, '校对资料', 'focus');
  await expect(linked).toHaveText('校对资料');
  await expect(primary).toHaveAccessibleName('继续专注');
});

test('窄屏通过详情更多启动专注，关闭原详情后可暂停、继续', async ({ page }, info) => {
  await setup(page);
  await page.setViewportSize({ width: 375, height: 740 });
  await task(page, '校对资料').click();
  await page.getByTestId('task-detail-more').click();
  await page.getByTestId('task-action-focus').click();
  await expect(page.getByTestId('task-detail-dialog')).toHaveCount(0);
  await expect(page.getByTestId('focus-linked-task')).toHaveText('校对资料');
  await expect(page.getByTestId('compact-rail-more')).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('focus-mobile.png') });
  const primary = page.getByTestId('focus-primary');
  await primary.click();
  await expect(primary).toHaveAccessibleName('继续专注');
  await primary.click();
  await expect(primary).toHaveAccessibleName('暂停专注');
});

test('专注选择过滤已放弃任务，支持方向键、确认和逐层返回', async ({ page }, info) => {
  await setup(page);
  await task(page, '准备展会').click({ button: 'right' });
  await page.getByTestId('task-row-menu-abandon').click();
  await expect(task(page, '准备展会')).toHaveCount(0);
  await switchView(page, '番茄钟');
  const trigger = page.getByTestId('focus-linked-task');
  await trigger.click();
  const menu = page.getByTestId('focus-linked-task-menu');
  await expect(menu.getByRole('option', { name: '准备展会' })).toHaveCount(0);
  await expect(page.getByTestId('focus-linked-task-none')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('option', { name: '校对资料' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveText('校对资料');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('option', { name: '校对资料' })).toBeFocused();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('focus-picker.png') });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('默认隐藏番茄钟时，临时从侧栏返回正在暂停的专注，不改用户配置', async ({ page }) => {
  // openReturningApp 会强制开启全部功能，无法覆盖新装默认的隐藏状态。
  await pinChineseUi(page);
  await page.addInitScript(() => {
    localStorage.setItem('heyta.onboarded', '1');
    localStorage.setItem('privacy.consent', JSON.stringify({ decision: 'local-only', decidedAt: new Date().toISOString() }));
  });
  await page.goto('/');
  const input = page.getByTestId('capture-input');
  await input.fill('核对图表');
  await input.press('Enter');
  await expect(task(page, '核对图表')).toBeVisible();
  const expectHidden = async () => {
    await expect(page.getByRole('tab', { name: '番茄钟' })).toHaveCount(0);
    await page.locator('.ht-rail__more button').click();
    await expect(page.locator('.ht-rail__more-menu')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '番茄钟' })).toHaveCount(0);
    await page.keyboard.press('Escape');
  };
  await expectHidden();
  const before = await page.evaluate(() => localStorage.getItem('heyta.shell.modules'));
  await invoke(page, '核对图表', 'focus');
  const primary = page.getByTestId('focus-primary');
  await expect(primary).toHaveAccessibleName('暂停专注');
  await primary.click();
  await expect(primary).toHaveAccessibleName('继续专注');
  await switchView(page, '任务');
  await switchView(page, '番茄钟');
  await expect(page.getByTestId('focus-linked-task')).toHaveText('核对图表');
  await expect(primary).toHaveAccessibleName('继续专注');
  await page.getByTestId('focus-abort').click();
  await expect(primary).toHaveAccessibleName('开始专注');
  await switchView(page, '任务');
  await expectHidden();
  expect(await page.evaluate(() => localStorage.getItem('heyta.shell.modules'))).toBe(before);
});
