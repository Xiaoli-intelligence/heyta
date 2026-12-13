import { test, expect } from '@playwright/test';
import { openReturningApp, switchView } from './helpers';
const labels = {
  tasks: '任务',
  notes: '便签',
  habits: '习惯',
  focus: '番茄钟',
  calendar: '日历',
  quadrant: '四象限',
  timeline: '时间线',
  countdown: '倒数纪念日',
  kanban: '看板',
  growth: '成长',
  trash: '回收站',
} as const;
test.describe.configure({ mode: 'parallel' });
const sizes = [
  [1440, 900],
  [1024, 720],
  [1023, 720],
  [390, 844],
] as const;
for (const key of Object.keys(labels) as (keyof typeof labels)[])
  test('布局 ' + key, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openReturningApp(page);
    if (key === 'kanban') {
      await page.locator('.ht-rail__more button').click();
      await page.getByRole('menuitem', { name: labels[key] }).click({ timeout: 4000 });
    } else if (key !== 'tasks') await switchView(page, labels[key]);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const content = page.locator('.ht-content');
      await expect(content).toBeVisible();
      await expect
        .poll(() => content.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      if (width < 1024) await expect(page.getByTestId('detail-column')).toBeHidden();
      if (key === 'focus') {
        await expect(page.getByTestId('focus-detail-pane')).toHaveCount(1);
        await expect(page.getByTestId('focus-manual')).toBeVisible();
        await expect(content.getByTestId('focus-detail-pane')).toHaveCount(width < 1024 ? 1 : 0);
      }
      await page.screenshot({ path: info.outputPath(key + width + '.png') });
    }
  });

test('便签跨栏编辑不丢草稿', async ({ page }, info) => {
  await openReturningApp(page);
  await switchView(page, '便签');
  const input = page.getByTestId('notes-input');
  await input.fill('便签原文');
  await input.press('Enter');
  await page.locator('[data-testid^="note-edit-"]').first().click();
  const editor = page.getByTestId('notes-editor-input');
  await editor.fill('跨栏草稿');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByTestId('detail-column').getByTestId('notes-editor')).toHaveCount(
      width === 390 ? 0 : 1,
    );
    await expect(editor).toHaveValue('跨栏草稿');
  }
  await page.screenshot({ path: info.outputPath('editor.png') });
  await page.getByTestId('notes-editor-save').click();
  await expect(page.getByTestId('notes-list')).toContainText('跨栏草稿');
});

test('共享邀请登录与取消保留原输入', async ({ page }, info) => {
  await openReturningApp(page, '/?shareToken=local-example');
  const name = page.getByTestId('share-join-name');
  await name.fill('本地协作');
  await page.getByTestId('share-join-sign-in').click();
  await expect(page.getByTestId('auth-form-email')).toBeVisible();
  await expect(name).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('discard-confirm')).toHaveCount(0);
  await expect(name).toHaveValue('本地协作');
  await expect(page.getByTestId('share-join-token')).toHaveValue('local-example');
  await page.screenshot({ path: info.outputPath('invite.png') });
  await name.press('Enter');
  await expect(page.getByTestId('auth-form-email')).toBeVisible();
  await expect(page.getByTestId('share-consent-modal')).toHaveCount(0);
});

test('同步入口打开与关闭登录框', async ({ page }) => {
  await openReturningApp(page);
  await page.getByTestId('sync-rail-action').click({ timeout: 6000 });
  await expect(page.getByTestId('auth-form-email')).toBeVisible();
  await page.getByTestId('auth-form-close').click();
  await expect(page.getByTestId('auth-form-email')).toBeHidden();
});

test('助手从浮层展开再收回，保留输入和原任务列表', async ({ page }, info) => {
  await page.setViewportSize({ width: 900, height: 760 });
  await openReturningApp(page);
  const id = (k: string) => page.getByTestId(k);
  await id('task-menu-open').click();
  await id('assistant-open').click();
  await id('ai-assistant-input').fill('本地草稿');
  await id('ai-assistant-expand').click();
  await expect(page.locator('.ht-main')).toBeHidden();
  await id('ai-assistant-expand').click();
  await expect(id('ai-assistant-input')).toBeVisible();
  await expect(id('ai-assistant-input')).toHaveValue('本地草稿');
  await page.screenshot({ path: info.outputPath('assistant.png') });
  await page.keyboard.press('Escape');
  await expect(id('ai-assistant-input')).toBeHidden();
  await expect(page.locator('.ht-main')).toBeVisible();
});

test('习惯打卡后在窄屏接续详情', async ({ page }, info) => {
  await openReturningApp(page);
  await switchView(page, '习惯');
  await page.getByTestId('habits-add-open').first().click();
  const dialog = page.getByTestId('habit-create-dialog');
  await dialog.getByLabel('新习惯名称', { exact: true }).fill('阅读');
  await dialog.getByRole('button', { name: '添加习惯', exact: true }).click();
  const row = page.locator('[data-testid^="habit-row-"]').filter({ hasText: '阅读' }).first();
  await row.click();
  await expect(page.getByTestId('detail-column').getByTestId('habit-pane')).toBeVisible();
  await page
    .getByTestId((await row.getAttribute('data-testid'))!.replace('habit-row-', 'habit-checkin-'))
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  await row.click();
  await expect(page.locator('.ht-content').getByTestId('habit-pane')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('checkin.png') });
});

test('专注开始、中止与补录，跨栏后记录可达', async ({ page }, info) => {
  await openReturningApp(page);
  await switchView(page, '番茄钟');
  await page.getByRole('button', { name: /^开始/ }).click();
  await page.getByRole('button', { name: /^中止/ }).click();
  await expect(page.getByTestId('focus-record')).toHaveCount(1);
  await page.getByTestId('detail-pane-toggle').click();
  await expect(page.getByTestId('focus-detail-pane')).toBeHidden();
  await page.getByTestId('detail-pane-toggle').click();
  await page.setViewportSize({ width: 390, height: 844 });
  const manual = page.locator('.ht-content').getByTestId('focus-manual');
  await manual.locator('input[type=number]').fill('15');
  await manual.getByRole('button').click({ timeout: 4500 });
  await expect(page.getByTestId('focus-record')).toHaveCount(2);
  await manual.scrollIntoViewIfNeeded();
  await expect(manual.getByRole('button')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('manual.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId('detail-column').getByTestId('focus-record')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('timer.png') });
});

test('搜索关闭后保留任务范围和侧栏实例', async ({ page }) => {
  await openReturningApp(page);
  const today = page.getByTestId('nav-scope-today');
  await today.click();
  const scope = await today.elementHandle();
  await page.keyboard.press('Meta+k');
  await expect(page.getByTestId('search-panel-input')).toBeVisible();
  expect(await scope?.evaluate((el) => el.isConnected)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-panel-input')).toBeHidden();
  expect(await scope?.evaluate((el) => el.isConnected)).toBe(true);
});
