import { expect, test } from '@playwright/test';
import { openReturningApp, switchView } from './helpers';

test('首次导览对齐实际控件，结束后可以从帮助重播', async ({ page }) => {
  await page.goto('/?lang=zh-CN');
  const tour = page.getByTestId('welcome-tour');
  await expect(tour).toBeVisible();
  await expect(tour).toHaveCSS('outline-style', 'none');
  const targetFrame = page.getByTestId('welcome-target');
  await expect(targetFrame).toBeVisible();
  // 计算样式中的颜色也含逗号，先排除括号内部再统计阴影层。
  const layers = await targetFrame.evaluate((el) =>
    getComputedStyle(el).boxShadow.replace(/\([^)]*\)/g, '').split(',').length);
  expect(layers).toBe(1);
  await page.keyboard.press('Tab');
  await expect.poll(() => tour.evaluate((el) => {
    const focused = el.ownerDocument.activeElement;
    return !!focused && el.contains(focused) && focused !== el && getComputedStyle(focused).outlineStyle !== 'none';
  })).toBe(true);
  for (const selector of ['[data-testid="capture-input"]', '.ht-rail__more > button',
    '[data-testid="quadrant-add-1"]', '[data-testid="timeline-axis"]']) {
    const target = page.locator(selector);
    await expect(target).toBeVisible();
    await expect.poll(async () => {
      const box = await target.boundingBox();
      const frame = await page.getByTestId('welcome-target').boundingBox();
      return box && frame && Math.abs(box.x - frame.x) < 2 && Math.abs(box.y - frame.y) < 2;
    }).toBe(true);
    await page.getByTestId(selector.includes('axis') ? 'welcome-start' : 'welcome-next').click();
  }
  await expect(tour).toBeHidden();
  await page.getByTestId('rail-help').click();
  await page.getByTestId('replay-tour').click();
  await expect(tour).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('replay-tour')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('capture-input')).toBeVisible();
  await expect(tour).toBeHidden();
});

test('每格新建任务默认留在本格，改名和排序只影响本格', async ({ page }) => {
  await openReturningApp(page);
  await switchView(page, '四象限');
  for (const slot of [1, 2, 3, 4]) {
    await page.getByTestId('quadrant-add-' + slot).click();
    await page.locator('#board-name').fill('样例任务' + slot);
    await page.getByTestId('board-save').click();
    await expect(page.getByTestId('quadrant-cell-' + slot)).toContainText('样例任务' + slot);
  }
  await page.getByTestId('quadrant-more-1').click();
  await page.getByText('编辑象限名称', { exact: true }).click();
  await page.locator('#board-name').fill('优先处理');
  await page.getByTestId('board-save').click();
  await expect(page.getByTestId('quadrant-cell-1')).toContainText('优先处理');
  await page.getByTestId('quadrant-more-4').click();
  await page.getByText('排序', { exact: true }).click();
  await page.getByText('按添加时间', { exact: true }).click();
  for (const slot of [4, 1]) {
    await page.getByTestId('quadrant-more-' + slot).click();
    await page.getByText('排序', { exact: true }).click();
    await expect(page.getByText('按添加时间', { exact: true })).toHaveAttribute('aria-pressed', String(slot === 4));
    await page.keyboard.press('Escape');
  }
});

test('第二个窗口等待 SQLite，关闭原窗口后自动读到同一任务', async ({ page, context }) => {
  await openReturningApp(page);
  const name = '验证本地数据交接';
  const input = page.getByTestId('capture-input');
  await input.fill(name);
  await input.press('Enter');
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  const other = await context.newPage();
  await other.goto('/?lang=zh-CN');
  await expect(other.getByTestId('error-retry')).toBeVisible();
  await expect(other.getByTestId('capture-input')).toBeHidden();
  await page.close();
  await expect(other.getByText(name, { exact: true }).first()).toBeVisible();
  await other.reload();
  await expect(other.getByText(name, { exact: true }).first()).toBeVisible();
});
